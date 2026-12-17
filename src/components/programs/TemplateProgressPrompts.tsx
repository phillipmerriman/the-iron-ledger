import { useEffect, useState } from 'react'
import type useProgramProgression from '@/hooks/useProgramProgression'
import type { PlannedEntry } from '@/hooks/useWeeklyPlan'
import type { Exercise } from '@/types/database'
import { stageLabel } from '@/lib/program-templates/wildman'
import ProgramProgressControls from './ProgramProgressControls'

interface TemplateProgressPromptsProps {
  /** The workout's entries — prompts show for any that belong to a template program */
  entries: PlannedEntry[]
  exercises: Exercise[]
  /** The page's useProgramProgression() result, so an answer here also updates the rest of the page */
  progression: ReturnType<typeof useProgramProgression>
}

/**
 * "Ready to progress?" prompts for the workout-complete modal. Mount it only while the modal
 * is open: it first reloads the programs' planned workouts, in case one was just edited.
 */
export default function TemplateProgressPrompts({ entries, exercises, progression }: TemplateProgressPromptsProps) {
  const [refreshed, setRefreshed] = useState(false)
  useEffect(() => {
    let mounted = true
    progression.refresh()
      .catch((err) => console.error('Failed to reload program workouts', err))
      .finally(() => { if (mounted) setRefreshed(true) })
    return () => { mounted = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (!refreshed || !progression.ready) return null

  const activationIds = [...new Set(entries.map((e) => e.program_id))]
  return (
    <>
      {activationIds.map((id) => {
        const status = progression.statusForActivation(id)
        if (!status) return null
        return (
          <div key={status.activation.id} className="rounded-lg border border-surface-200 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-surface-400">{status.program.name}</p>
            <p className="mb-2 text-sm text-surface-700">
              Stage {status.progress.stage_index + 1} of {status.stages.length}: {stageLabel(status.stage, status.config)}
              {status.config.increment_mode === 'auto' &&
                ` · ${Math.min(status.completedInStage, status.requiredInStage)}/${status.requiredInStage} sessions`}
            </p>
            <ProgramProgressControls status={status} progression={progression} variant="complete"
              exerciseName={exercises.find((e) => e.id === status.config.exercise_id)?.name} />
          </div>
        )
      })}
    </>
  )
}
