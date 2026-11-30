/**
 * A tracker's changes, as Settings → Trackers' rows and a tracker's page make them (the web's
 * tracker rows and edit form): pausing or resuming, deleting, and saving the edit, after
 * which an assignment it added is offered to the tracker's flights that have none (core's
 * applyAssignmentOffer). The app's trackers are bootstrap's, so it's reloaded after each.
 */
import { Alert } from 'react-native';
import { applyTrackerAssignment, deleteTracker, getTrackerUnassigned, updateTracker, type Tracker, type TrackerUpdateRequest, type TrackerUpdateResponse } from '@wingbeat/core/api/trackers';
import { applyAssignmentOffer, TRACKER_CREDENTIALS_CLEARED, trackerAssignmentsAdded, trackerDeleteQuestion } from '@wingbeat/core/settings';
import { useAccounts } from './accounts-context';
import { useBootstrap } from './bootstrap-context';
import { confirmDestructive, type RunAction } from './use-busy';

export function useTrackerActions(run: RunAction) {
  const { client } = useAccounts();
  const { bootstrap, reload } = useBootstrap();

  const setActive = (tracker: Tracker, active: boolean) => run(active ? 'Couldn’t resume the tracker' : 'Couldn’t pause the tracker', async () => {
    if (!client) return;
    await updateTracker(client, tracker.id, { active });
    await reload();
  });

  /** Asks first; onDeleted follows a delete (a tracker's page goes back). */
  const remove = (tracker: Tracker, onDeleted?: () => void) =>
    confirmDestructive(run, 'Delete Tracker', trackerDeleteQuestion(tracker), 'Delete', 'Couldn’t delete the tracker', async () => {
      if (!client) return;
      await deleteTracker(client, tracker.id);
      // Back first, so the page doesn't show its "not on the server" placeholder after the reload.
      onDeleted?.();
      await reload();
    });

  /**
   * Saves the edit form's body; onSaved follows the save. Then, one Alert at a time: the access
   * code's removal, and the offer of a new assignment to the tracker's flights without one.
   */
  const save = async (tracker: Tracker, body: TrackerUpdateRequest, onSaved: () => void) => {
    let saved: TrackerUpdateResponse | undefined;
    // The pilots the offer names; a tracker edit doesn't change them.
    const pilots = bootstrap?.pilots ?? [];
    await run('Couldn’t save the tracker', async () => {
      if (!client) return;
      saved = await updateTracker(client, tracker.id, body);
      await reload();
      onSaved();
    });
    if (!saved || !client) return;
    if (saved.credentials_cleared) await alertDismissed('Access Code Removed', TRACKER_CREDENTIALS_CLEARED);
    const added = trackerAssignmentsAdded(tracker, body);
    if (!added.aircraft && !added.pilot) return;
    // As the web's: no offer when the counts can't be read.
    const counts = await getTrackerUnassigned(client, tracker.id).catch(() => null);
    const updated = {
      name: body.name ?? tracker.name,
      assigned_aircraft: body.assigned_aircraft !== undefined ? body.assigned_aircraft : tracker.assigned_aircraft,
      assigned_pilot: body.assigned_pilot !== undefined ? body.assigned_pilot : tracker.assigned_pilot,
    };
    const offer = counts && applyAssignmentOffer(updated, added, counts, pilots);
    if (!offer) return;
    Alert.alert('Assign Existing Flights?', offer.message, [
      { text: 'Not Now', style: 'cancel' },
      { text: 'Assign', onPress: () => run('Couldn’t update the existing flights', async () => { await applyTrackerAssignment(client, tracker.id, offer.request); }) },
    ]);
  };

  return { setActive, remove, save };
}

/** An Alert with only OK, resolved when it's dismissed (so the next one isn't shown over it). */
const alertDismissed = (title: string, message: string) =>
  new Promise<void>((resolve) => Alert.alert(title, message, [{ text: 'OK', onPress: () => resolve() }], { onDismiss: () => resolve() }));
