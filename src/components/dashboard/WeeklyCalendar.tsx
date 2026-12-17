import { useState, useMemo, useRef, useEffect } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { format, isToday, isSameDay, isFuture } from 'date-fns'
import { formatWeekLabel } from '@/lib/week-label'
import { ChevronLeft, ChevronRight, Pencil } from 'lucide-react'
import useWeeklyPlan, { SESSIONS } from '@/hooks/useWeeklyPlan'
import useExercises from '@/hooks/useExercises'
import type { Exercise, Program, ProgramActivation, SkippedDay, WorkoutSession, UpdateDto, InsertDto } from '@/types/database'
import { cn } from '@/lib/utils'
import { getExerciseColorClasses, calcEntryVolume } from '@/types/common'
import { useAuth } from '@/contexts/AuthContext'
import { useTheme } from '@/contexts/ThemeContext'
import DayDetailModal from './DayDetailModal'
import WorkoutCompleteModal from './WorkoutCompleteModal'
import TemplateProgressPrompts from '@/components/programs/TemplateProgressPrompts'
import type useProgramProgression from '@/hooks/useProgramProgression'
import ProgramMark from '@/components/programs/ProgramMark'
import { programNameLookup } from '@/lib/program-names'
import type { PlannedEntry } from '@/hooks/useWeeklyPlan'

interface WeeklyCalendarProps {
  /** Omit the title in the list header (the surrounding panel shows it) */
  hideTitle?: boolean
  sessions: WorkoutSession[]
  activations?: ProgramActivation[]
  programs?: Program[]
  exercises?: Exercise[]
  plannedEntries?: PlannedEntry[]
  onUpdateSession?: (id: string, values: UpdateDto<'workout_sessions'>) => Promise<unknown>
  onCreateSession?: (values: Omit<InsertDto<'workout_sessions'>, 'user_id'>) => Promise<unknown>
  onDeleteSession?: (id: string) => Promise<unknown>
  /** Skipped days by yyyy-MM-dd */
  skippedDays?: Map<string, SkippedDay>
  onSkipDay?: (date: string, reason: string | null) => Promise<void>
  onUnskipDay?: (date: string) => Promise<void>
  /** The page's program progression, for "Ready to increment?" after completing a workout */
  progression?: ReturnType<typeof useProgramProgression>
}

export default function WeeklyCalendar({ hideTitle, sessions, activations = [], programs = [], exercises: exercisesProp, plannedEntries: entriesProp, onUpdateSession, onCreateSession, skippedDays, onSkipDay, onUnskipDay, progression }: WeeklyCalendarProps) {
  const { profile } = useAuth()
  const { skinDef } = useTheme()
  const preferredUnit = profile?.preferred_weight_unit ?? 'lbs'
  const [selectedDay, setSelectedDay] = useState<Date | null>(null)
  const [completeModal, setCompleteModal] = useState<{ dayLabel: string; entries: PlannedEntry[] } | null>(null)
  const activationIds = useMemo(() => activations.map((a) => a.id), [activations])
  const programNameFor = useMemo(() => programNameLookup(programs, activations), [programs, activations])

  const [searchParams, setSearchParams] = useSearchParams()
  const weekDelta = Number(searchParams.get('week')) || 0
  function setWeekDelta(update: number | ((prev: number) => number)) {
    const next = typeof update === 'function' ? update(weekDelta) : update
    setSearchParams((prev) => {
      const params = new URLSearchParams(prev)
      if (next === 0) params.delete('week')
      else params.set('week', String(next))
      return params
    }, { replace: true })
  }
  const isCurrentWeek = weekDelta === 0

  const { days, dateKeys, getEntriesForDate, removeEntry, updateEntry } = useWeeklyPlan({
    weekOffset: weekDelta,
    programIds: activationIds.length > 0 ? activationIds : undefined,
    includeUnscoped: true,
    prefetchedEntries: entriesProp,
  })
  const { exercises: fetchedExercises } = useExercises({ skip: !!exercisesProp })
  const exercises = exercisesProp ?? fetchedExercises

  function getExercise(exerciseId: string) {
    return exercises.find((e) => e.id === exerciseId)
  }

  function getSessionSlot(ws: WorkoutSession): string {
    const match = ws.notes?.match(/^session:(.+)$/)
    return match ? match[1] : 'all'
  }

  function isSlotCompleted(day: Date, slot: string) {
    const daySessions = sessions.filter((s) => isSameDay(new Date(s.started_at), day))
    return daySessions.some((s) => {
      if (!s.completed_at) return false
      const wsSlot = getSessionSlot(s)
      return wsSlot === slot || wsSlot === 'all' || slot === 'all'
    })
  }

  function dayStatus(day: Date) {
    const daySessions = sessions.filter((s) => isSameDay(new Date(s.started_at), day))
    if (daySessions.length === 0) return 'none'
    if (!daySessions.every((s) => s.completed_at)) {
      if (daySessions.some((s) => s.completed_at)) return 'partial'
      return isToday(day) ? 'in_progress' : 'none'
    }
    // All existing sessions are completed — but check if all planned slots are covered
    const dateKey = format(day, 'yyyy-MM-dd')
    const planned = getEntriesForDate(dateKey)
    const plannedSlots = new Set(planned.map((e) => e.session))
    const completedSlots = new Set(daySessions.filter((s) => s.completed_at).map(getSessionSlot))
    const hasAllSlot = completedSlots.has('all')
    for (const slot of plannedSlots) {
      if (!completedSlots.has(slot) && !hasAllSlot && slot !== 'all') return 'partial'
    }
    return 'completed'
  }

  function allCompleted(day: Date) {
    const daySessions = sessions.filter((s) => isSameDay(new Date(s.started_at), day))
    if (daySessions.length === 0 || !daySessions.every((s) => s.completed_at)) return false
    const dateKey = format(day, 'yyyy-MM-dd')
    const planned = getEntriesForDate(dateKey)
    const plannedSlots = new Set(planned.map((e) => e.session))
    const completedSlots = new Set(daySessions.filter((s) => s.completed_at).map(getSessionSlot))
    const hasAllSlot = completedSlots.has('all')
    for (const slot of plannedSlots) {
      if (!completedSlots.has(slot) && !hasAllSlot && slot !== 'all') return false
    }
    return true
  }

  function getSessionsForDay(day: Date) {
    return sessions.filter((s) => isSameDay(new Date(s.started_at), day))
  }

  function getExerciseName(exerciseId: string) {
    return exercises.find((e) => e.id === exerciseId)?.name ?? 'Unknown'
  }

  async function handleToggleComplete(session: WorkoutSession) {
    if (!onUpdateSession) return
    if (session.completed_at) {
      await onUpdateSession(session.id, { completed_at: null })
    } else {
      await onUpdateSession(session.id, { completed_at: new Date().toISOString() })
      if (selectedDay) {
        const dateKey = format(selectedDay, 'yyyy-MM-dd')
        const planned = getEntriesForDate(dateKey)
        if (planned.length > 0) {
          setSelectedDay(null)
          setCompleteModal({ dayLabel: format(selectedDay, 'EEEE, MMM d'), entries: planned })
        }
      }
    }
  }

  async function handleMarkDayComplete(day: Date) {
    const dateKey = format(day, 'yyyy-MM-dd')
    const planned = getEntriesForDate(dateKey)

    // Re-complete any undone sessions first
    const undone = getSessionsForDay(day).filter((s) => !s.completed_at)
    if (undone.length > 0 && onUpdateSession) {
      for (const s of undone) {
        await onUpdateSession(s.id, { completed_at: new Date().toISOString() })
      }
    } else if (onCreateSession) {
      const names = planned.map((e) => getExerciseName(e.exercise_id))
      const sessionName = names.length > 0 ? names.join(', ') : 'Workout'
      const totalWeight = planned.reduce((sum, entry) =>
        sum + calcEntryVolume(entry.sets, entry.reps, entry.rep_type, entry.reps_right, entry.weight, entry.weight_unit, preferredUnit), 0)
      const dayStr = format(day, 'yyyy-MM-dd')
      await onCreateSession({
        name: sessionName,
        started_at: `${dayStr}T09:00:00.000Z`,
        completed_at: `${dayStr}T10:00:00.000Z`,
        total_weight_moved: totalWeight > 0 ? `${totalWeight.toLocaleString()} ${preferredUnit}` : null,
        notes: 'session:all',
      })
    }

    setSelectedDay(null)
    setCompleteModal({ dayLabel: format(day, 'EEEE, MMM d'), entries: planned })
  }

  const daySessions = selectedDay ? getSessionsForDay(selectedDay) : []
  const dayPlanned = selectedDay ? getEntriesForDate(format(selectedDay, 'yyyy-MM-dd')) : []
  const isFutureDay = selectedDay ? isFuture(selectedDay) : false
  const selectedSkip = selectedDay ? skippedDays?.get(format(selectedDay, 'yyyy-MM-dd')) : undefined

  // Compute weekly total volume across completed session slots from planned entries
  let weekTotal = 0
  days.forEach((day, i) => {
    const status = dayStatus(day)
    if (status !== 'completed' && status !== 'partial') return
    const planned = getEntriesForDate(dateKeys[i])
    for (const entry of planned) {
      if (isSlotCompleted(day, entry.session)) {
        weekTotal += calcEntryVolume(entry.sets, entry.reps, entry.rep_type, entry.reps_right, entry.weight, entry.weight_unit, preferredUnit)
      }
    }
  })

  const dashWeekParam = weekDelta !== 0 ? `&dashweek=${weekDelta}` : ''
  const planLink = `/plan?from=dashboard${dashWeekParam}`

  const list = skinDef.weekLayout === 'list'

  const scrollRef = useRef<HTMLDivElement>(null)
  const todayRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    // Grid layout scrolls sideways on mobile; center today. The list has nothing to scroll.
    if (list) return
    if (isCurrentWeek && todayRef.current && scrollRef.current) {
      todayRef.current.scrollIntoView({ inline: 'center', block: 'nearest', behavior: 'instant' })
    }
  }, [isCurrentWeek, weekDelta, list])

  const weekLabel = formatWeekLabel(weekDelta)

  return (
    <div>
      {list ? (
        // HUD header. With the title in the panel heading: prev/next (+ Today) left under it, Plan right.
        // Otherwise: title left; Today, prev/next and Plan right.
        (() => {
          const todayBtn = !isCurrentWeek && (
            <button
              onClick={() => setWeekDelta(0)}
              className="h-6 px-3 text-[11px] font-semibold uppercase tracking-[0.16em] text-primary-600 hover:bg-hover"
            >
              Today
            </button>
          )
          const arrows = (
            <>
              <button
                onClick={() => setWeekDelta((d) => d - 1)}
                className="flex h-6 w-10 items-center justify-center border border-border hover:bg-hover"
                aria-label="Previous week"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                onClick={() => setWeekDelta((d) => d + 1)}
                className="flex h-6 w-10 items-center justify-center border border-border hover:bg-hover"
                aria-label="Next week"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </>
          )
          const plan = (
            <Link
              to={planLink}
              className="inline-flex h-6 items-center gap-1.5 px-2 text-xs font-semibold uppercase tracking-[0.16em] text-warning-500 hover:text-warning-600"
            >
              <Pencil className="h-3.5 w-3.5" />
              Plan
            </Link>
          )
          return hideTitle ? (
            <div className="mb-4 flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">{arrows}{todayBtn}</div>
              {plan}
            </div>
          ) : (
            <div className="mb-4 flex items-center justify-between gap-2">
              <h3 className="text-sm font-bold uppercase tracking-[0.2em] text-primary-600">{weekLabel}</h3>
              <div className="flex items-center gap-1.5">{todayBtn}{arrows}<span className="ml-2">{plan}</span></div>
            </div>
          )
        })()
      ) : (
      <div className="mb-3 flex items-center justify-between">
        <div className="flex items-center gap-1">
          <button
            onClick={() => setWeekDelta((d) => d - 1)}
            className="rounded-lg p-1 text-surface-400 hover:bg-surface-100 hover:text-surface-600"
            aria-label="Previous week"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>
          <h3 className="text-sm font-semibold text-surface-700">
            {weekLabel}
          </h3>
          <button
            onClick={() => setWeekDelta((d) => d + 1)}
            className="rounded-lg p-1 text-surface-400 hover:bg-surface-100 hover:text-surface-600"
            aria-label="Next week"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
          {!isCurrentWeek && (
            <button
              onClick={() => setWeekDelta(0)}
              className="ml-1 rounded-lg px-2 py-0.5 text-[11px] font-medium text-primary-600 hover:bg-primary-50"
            >
              Today
            </button>
          )}
        </div>
        <Link
          to={planLink}
          className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-primary-600 hover:bg-primary-50"
        >
          <Pencil className="h-3 w-3" />
          Plan
        </Link>
      </div>
      )}

      <div
        ref={scrollRef}
        className={cn(
          list
            ? 'flex flex-col gap-2'
            : 'flex gap-1 overflow-x-auto pb-1 md:grid md:grid-cols-7 md:overflow-visible md:pb-0',
        )}
      >
        {days.map((day, i) => {
          const dateKey = dateKeys[i]
          const today = isToday(day)
          const status = dayStatus(day)
          const planned = getEntriesForDate(dateKey)
          const skipped = status !== 'completed' && !!skippedDays?.has(dateKey)

          return (
            <div
              key={dateKey}
              ref={today ? todayRef : undefined}
              onClick={() => setSelectedDay(day)}
              className={cn(
                'cursor-pointer rounded-lg border transition-colors hover:border-primary-300',
                list
                  ? 'flex min-h-[60px] items-center gap-5 px-4 py-2.5'
                  : 'flex min-h-[80px] w-[80px] flex-shrink-0 flex-col p-1.5 md:w-auto md:min-w-0 md:flex-shrink',
                today ? 'border-primary-300 bg-surface-100' : 'border-surface-300 bg-surface-50',
                status === 'completed' && !today && 'border-primary-400 bg-surface-100',
                list && today && 'ui-week-today',
                skipped && 'border-dashed opacity-60',
              )}
            >
              {list ? (
                // Day label: small weekday over a big plain number; amber for today, teal once completed
                <div className="flex w-11 shrink-0 flex-col items-center">
                  <span className={cn('text-[11px] font-semibold uppercase tracking-[0.16em]', today ? 'text-warning-500' : 'text-surface-600')}>
                    {format(day, 'EEE')}
                  </span>
                  <span
                    className={cn(
                      'text-2xl font-bold leading-tight',
                      today ? 'text-warning-500'
                        : status === 'completed' ? 'text-primary-500'
                        : status === 'in_progress' || status === 'partial' ? 'text-warning-600'
                        : 'text-surface-800',
                    )}
                  >
                    {format(day, 'd')}
                  </span>
                </div>
              ) : (
              <div className="mb-1 flex items-center justify-between">
                <span
                  className={cn(
                    'text-[11px] font-semibold',
                    today ? 'text-primary-600' : 'text-surface-500',
                  )}
                >
                  {format(day, 'EEE')}
                </span>
                <span
                  className={cn(
                    'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-bold',
                    today && 'bg-primary-500 text-on-primary',
                    status === 'completed' && !today && 'bg-primary-100 text-primary-700',
                    status === 'in_progress' && !today && 'bg-warning-500/20 text-warning-600',
                    status === 'none' && !today && 'text-surface-400',
                  )}
                >
                  {format(day, 'd')}
                </span>
              </div>
              )}

              <div className={cn(list ? 'flex min-w-0 flex-1 flex-wrap items-center gap-1' : 'flex min-w-0 flex-col gap-0.5 overflow-hidden')}>
                {(() => {
                  const sessionGroups = SESSIONS
                    .map((s) => ({ session: s, entries: planned.filter((e) => e.session === s) }))
                    .filter((g) => g.entries.length > 0)
                  return sessionGroups.map((group, gi) => (
                    <div key={group.session} className={cn(list && 'contents')}>
                      {gi > 0 && (list ? (
                        <span className="mx-1 h-4 w-px bg-primary-500/50" aria-hidden="true" />
                      ) : (
                        <div className="my-0.5 flex items-center gap-1">
                          <div className="h-px flex-1 bg-surface-200" />
                          <span className="text-[7px] font-medium uppercase text-surface-300">{group.session === 'all' ? '—' : group.session === 'noon' ? '☀' : '☾'}</span>
                          <div className="h-px flex-1 bg-surface-200" />
                        </div>
                      ))}
                      {group.entries.map((entry) => {
                        const ex = getExercise(entry.exercise_id)
                        const color = getExerciseColorClasses(ex?.color ?? null)
                        const slotDone = isSlotCompleted(day, entry.session)
                        const programName = programNameFor(entry.program_id)
                        const vol = slotDone
                          ? calcEntryVolume(entry.sets, entry.reps, entry.rep_type, entry.reps_right, entry.weight, entry.weight_unit, preferredUnit)
                          : 0
                        return (
                          <div
                            key={entry.id}
                            className={cn(
                              'truncate rounded leading-tight',
                              list ? 'ui-chip max-w-full border px-2.5 py-1 text-xs' : 'px-1 py-0.5 text-[10px]',
                              ex?.color ? `${color.bg} ${color.text} ${color.border}` : 'border-surface-200 bg-surface-100 text-surface-600',
                            )}
                            title={[ex?.name ?? 'Unknown', programName && `Part of ${programName}`].filter(Boolean).join('\n')}
                          >
                            {programName && <ProgramMark name={programName} className="mr-1 align-[-0.125em] opacity-80" />}
                            {ex?.name ?? 'Unknown'}
                            {vol > 0 && (
                              <span className="ml-0.5 opacity-60">{vol.toLocaleString()}</span>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  ))
                })()}

                {planned.length === 0 && list && (
                  <span className="text-[11px] font-semibold uppercase tracking-[0.2em] text-surface-400">{skipped ? 'Skipped' : 'Rest'}</span>
                )}
                {planned.length > 0 && skipped && list && (
                  <span className="ml-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-surface-400">Skipped</span>
                )}
              </div>

              {(status === 'completed' || status === 'partial') && (() => {
                const dayTotal = planned.reduce((sum, entry) =>
                  isSlotCompleted(day, entry.session)
                    ? sum + calcEntryVolume(entry.sets, entry.reps, entry.rep_type, entry.reps_right, entry.weight, entry.weight_unit, preferredUnit)
                    : sum, 0)
                return dayTotal > 0 ? (
                  <div className={cn('text-[9px] font-semibold text-primary-600', list ? 'shrink-0 text-[11px]' : 'mt-auto pt-1 text-center')}>
                    {dayTotal.toLocaleString()} {preferredUnit}
                  </div>
                ) : null
              })()}

              {planned.length === 0 && !list && (
                <div className="flex flex-1 items-center justify-center">
                  <span className="text-[10px] text-surface-300">{skipped ? 'Skipped' : 'Rest'}</span>
                </div>
              )}
              {planned.length > 0 && skipped && !list && (
                <span className="mt-auto pt-1 text-center text-[9px] font-medium text-surface-400">Skipped</span>
              )}
            </div>
          )
        })}
      </div>

      {weekTotal > 0 && (
        <div className="mt-2 rounded-lg bg-primary-50 px-3 py-1.5 text-center">
          <span className="font-display text-xs font-bold text-primary-700">
            Total Weight Moved: {weekTotal.toLocaleString()} {preferredUnit}
          </span>
        </div>
      )}

      <DayDetailModal
        selectedDay={selectedDay}
        onClose={() => setSelectedDay(null)}
        daySessions={daySessions}
        dayPlanned={dayPlanned}
        exercises={exercises}
        preferredUnit={preferredUnit}
        isFutureDay={isFutureDay}
        allCompleted={selectedDay ? allCompleted(selectedDay) : false}
        isSlotCompleted={isSlotCompleted}
        onToggleComplete={onUpdateSession ? handleToggleComplete : undefined}
        onMarkDayComplete={(onCreateSession || onUpdateSession) ? handleMarkDayComplete : undefined}
        onRemoveEntry={removeEntry}
        skipped={selectedSkip ? { pushedBack: selectedSkip.activation_ids.length > 0, reason: selectedSkip.reason ?? null } : null}
        onSkipDay={onSkipDay ? (d, reason) => onSkipDay(format(d, 'yyyy-MM-dd'), reason) : undefined}
        onUnskipDay={onUnskipDay ? (d) => onUnskipDay(format(d, 'yyyy-MM-dd')) : undefined}
        onUpdateEntry={updateEntry}
        programNameFor={programNameFor}
      />

      <WorkoutCompleteModal
        open={!!completeModal}
        onClose={() => setCompleteModal(null)}
        dayLabel={completeModal?.dayLabel ?? ''}
        entries={completeModal?.entries ?? []}
        exercises={exercises}
        preferredUnit={preferredUnit}
      >
        {completeModal && progression && (
          <TemplateProgressPrompts entries={completeModal.entries} exercises={exercises} progression={progression} />
        )}
      </WorkoutCompleteModal>
    </div>
  )
}
