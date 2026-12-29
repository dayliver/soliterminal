/**
 * The whole app as a pure state machine. `handleKey`, `tick` and the
 * `apply…` functions take an `App` and return the next one, and `viewOf` turns
 * it into a `View` to draw. Time and new deals are passed in, so tests run
 * without timers. The modules depend on each other in one direction only:
 * state ← verdicts ← moves ← cursor, deals ← dialogs ← view, keys.
 */
export {
  abandon,
  type App,
  applyRating,
  type AppOptions,
  CEREMONY_MS,
  createApp,
  type Culprit,
  type Dealer,
  type DealsScreen,
  DEFEAT_MS,
  DIALOG_GUARD_MS,
  type DialogKind,
  type Held,
  type Known,
  playTime,
  redealsUsed,
  resumeApp,
  type ResumeOptions,
  type Stall,
  stampDialog,
  type Status,
} from './state.ts';
export { choiceKey } from './dialogs.ts';
export { viewOf } from './view.ts';
export { applyAhead, applyDeepVerdict, applyVerdict, atRisk, liveSuspect, slackCheck, withCulprits } from './verdicts.ts';
export { liveTargets } from './moves.ts';
export { applyDealLevel, applyShared, offerDeal } from './deals.ts';
export { animating, handleKey, tick } from './keys.ts';
