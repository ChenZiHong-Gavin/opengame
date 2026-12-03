import type { WorkspacePage } from './workspacePageRouting';

/** The route facts that decide whether the first-visit MAGI-2 launch modal may take over the screen. */
export type Magi2ModalRouteState = Pick<WorkspacePage, 'settings' | 'superAgentChat' | 'scenarioRun'>
  & Partial<Pick<WorkspacePage, 'gameId' | 'designProject'>>;

/**
 * The full-screen autoplay launch modal must not hijack a page where the user came to get something done:
 *  - any Settings surface (`/settings/*`, Brand Kit, MCP setup) — e.g. pasting a provider API key;
 *  - the project editor (`editorRoute`: the route itself is the editor, i.e. no workspace page is open). A
 *    template library or template detail opened from the editor is an overlay on that same route, so it
 *    stays suppressed there too — otherwise the modal would pop mid-edit and steal the overlay's focus return;
 *  - an open piece of work: a Super Agent conversation, a game project, a design project, a scenario run.
 *
 * Suppressing is not "seen": the modal marks fatigue only when it actually opens, so a suppressed first
 * visit still gets its one exposure once the user reaches an allowed page (home, Explore, a landing page).
 */
export function isMagi2ModalRouteSuppressed(page: Magi2ModalRouteState, editorRoute: boolean): boolean {
  return Boolean(page.settings)
    || editorRoute
    || Boolean(page.superAgentChat)
    || Boolean(page.gameId)
    || Boolean(page.designProject)
    || Boolean(page.scenarioRun);
}
