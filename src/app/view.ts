/**
 * What the screen shows of an `App`: the `View` the layout draws.
 */
import { pastGame, statsFor } from '../stats.ts';
import type { View } from '../ui/layout.ts';
import { afterWin, type App, dealLimit, DEFEAT_MS, playTime } from './state.ts';
import { dialogView } from './dialogs.ts';
import { atRisk, heldWarning, noSlack } from './verdicts.ts';
import { liveTargets } from './moves.ts';

export function viewOf(app: App, now: number): View {
  const elapsedMs = playTime(app, now);
  const warning = app.dialog ? undefined : heldWarning(app);
  return {
    danger: warning === undefined ? undefined : { message: app.message.includes(warning.text), multiple: warning.multiple },
    tight: noSlack(app) || undefined,
    risk: (!app.dialog && atRisk(app)) || undefined,
    cursor: app.cursor,
    selected: app.selected,
    held: app.held,
    targets: liveTargets(app),
    message: app.message,
    elapsedMs,
    paused: app.pausedAt !== undefined,
    record: statsFor(app.stats, app.game.drawMode),
    lostBefore: pastGame(app.stats, app.game.seed, app.game.drawMode, 'lost', dealLimit(app))?.at,
    status: app.status,
    dialog: dialogView(app),
    // The confetti keeps falling behind the results until they are put away.
    celebration: (app.celebrating || afterWin(app)) && app.finishedAt !== undefined ? now - app.finishedAt : undefined,
    // Once it has run, the board stays faded behind the dialog.
    defeat: app.defeat && app.dialog === 'lost' ? (app.defeat.done ? DEFEAT_MS : Math.min(DEFEAT_MS, Math.max(0, now - app.defeat.at))) : undefined,
  };
}
