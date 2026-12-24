import { Switch, Route, Redirect, Router as WouterRouter, useRoute, useSearch } from "wouter";
import { QueryClientProvider } from "@tanstack/react-query";
import { lazy, Suspense, type ComponentType, type ReactNode } from "react";

import { Toaster } from "@/components/ui/toaster";
import { SaveFilesDialog } from "@/components/save-files-dialog";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/confirm-dialog";
import { Layout } from "@/components/layout";
import { LoadingState } from "@/components/data-states";
import { RouteErrorBoundary } from "@/components/route-error-boundary";
import { BrandProvider, usePlatform } from "@/lib/brand-context";
import { ThemeProvider } from "@/lib/theme-context";
import { createAppQueryClient } from "@/lib/query-client";
import { AdminShell } from "@/components/admin-shell";
import { LandingRoutes } from "@/pages/landing";
import { useCurrentAdmin } from "@/lib/admin-auth";
import { AVAILABILITY_LINK_ROUTES } from "@/lib/availability-routes";
// Home (and the landing tree above) stay statically imported so first paint of
// the most-visited page isn't gated on fetching a second chunk. Everything else
// is route-split via React.lazy below.
import Home from "@/pages/home";
import NotFound from "@/pages/not-found";

// --- Public stats pages (lazy) ----------------------------------------------
const HonourBoards = lazy(() => import("@/pages/honour-boards"));
const Players = lazy(() => import("@/pages/players"));
const PlayerDetail = lazy(() => import("@/pages/player-detail"));
const PersonDetail = lazy(() => import("@/pages/person-detail"));
const Matches = lazy(() => import("@/pages/matches"));
const MatchDetail = lazy(() => import("@/pages/match-detail"));
const FixturesResults = lazy(() => import("@/pages/fixtures-results"));
const Grades = lazy(() => import("@/pages/grades"));
const GradeLeaderboard = lazy(() => import("@/pages/grade-leaderboard"));
const Records = lazy(() => import("@/pages/records"));
const Premierships = lazy(() => import("@/pages/premierships"));
const Compare = lazy(() => import("@/pages/compare"));
const StatDetail = lazy(() => import("@/pages/stat-detail"));
const JuniorsAwards = lazy(() => import("@/pages/juniors-awards"));
const JuniorsDashboard = lazy(() => import("@/pages/juniors-dashboard"));
const JuniorsMatches = lazy(() => import("@/pages/juniors-matches"));
const JuniorsMatchDetail = lazy(() => import("@/pages/juniors-match-detail"));
const JuniorsFixtures = lazy(() => import("@/pages/juniors-fixtures"));
const JuniorsFixtureDetail = lazyNamed(
  () => import("@/pages/juniors-fixtures"),
  "JuniorsFixtureDetail",
);
const JuniorsPremierships = lazy(() => import("@/pages/juniors-premierships"));
const JuniorsPlayers = lazy(() => import("@/pages/juniors-players"));
const JuniorsPlayerDetail = lazy(() => import("@/pages/juniors-player-detail"));
const JuniorsOfficeBearers = lazy(() => import("@/pages/juniors-office-bearers"));

// --- Admin / kiosk / special-purpose pages (lazy) ----------------------------
// This is the heavy tree (Social Studio, card editors, import tooling, honour
// board kiosk). Splitting it keeps all of that out of the public entry chunk.
const AdminHub = lazy(() => import("@/pages/admin"));
const AdminUsers = lazy(() => import("@/pages/admin-users"));
const AdminReset = lazy(() => import("@/pages/admin-reset"));
const AdminStudioEditor = lazy(() => import("@/pages/admin-studio-editor"));
const AdminKindTemplateEditor = lazy(() => import("@/pages/admin-kind-template-editor"));
const AdminTemplateEditor = lazy(() => import("@/pages/admin-template-editor"));
const AdminSetDraftEditor = lazy(() => import("@/pages/admin-set-draft-editor"));
const AdminSetSlideEditor = lazy(() => import("@/pages/admin-set-slide-editor"));
// admin-groups exposes NAMED exports, so map each to a default for lazy().
function lazyNamed<M extends Record<string, unknown>, K extends keyof M>(
  loader: () => Promise<M>,
  key: K,
) {
  return lazy(() => loader().then((m) => ({ default: m[key] as ComponentType })));
}
const AdminSocialGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminSocialGroup");
const AdminSettingsGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminSettingsGroup");
const AdminPeopleGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminPeopleGroup");
const AdminHonoursGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminHonoursGroup");
const AdminDataGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminDataGroup");
const AdminImportGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminImportGroup");
const AdminSelectionGroup = lazyNamed(() => import("@/pages/admin-groups"), "AdminSelectionGroup");
const CaptainPage = lazy(() => import("@/pages/captain"));
const SelectionHub = lazy(() => import("@/pages/selection-hub"));
const CaptainSelectionHub = lazyNamed(() => import("@/pages/selection-hub"), "CaptainSelectionHub");
const AdminAvailability = lazy(() => import("@/pages/admin-availability"));
// The personal availability link a player or parent opens from their SMS/email.
const AvailabilityRespond = lazy(() => import("@/pages/availability-respond"));
const CardRenderHarness = lazy(() => import("@/pages/card-render-harness"));
// Dev-only kiosk harness on sample data; compiled out of production builds.
const KioskFixtureHarness =
  import.meta.env.MODE === "development"
    ? lazy(() => import("@/pages/kiosk-fixture-harness"))
    : null;
const AdminStarterProofs = lazy(() => import("@/pages/admin-starter-proofs"));
const HonoursDisplay = lazy(() => import("@/pages/honours-display"));
const AwardsNightShow = lazy(() => import("@/pages/awards-night-show"));
const HonoursKiosk = lazy(() => import("@/pages/honours-kiosk"));
const HonoursKioskPreview = lazy(() => import("@/pages/honours-kiosk-preview"));

const queryClient = createAppQueryClient();

/** Shared route-chunk fallback shown while a lazy page's chunk downloads. */
function RouteFallback() {
  return <LoadingState label="Loading page…" />;
}

/**
 * Every route tree mounts through this: a render error in one page is caught
 * and shown inline (the Layout chrome stays up), and a lazy chunk shows the
 * shared fallback while it downloads.
 */
function RouteSuspense({ children }: { children: ReactNode }) {
  return (
    <RouteErrorBoundary>
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
    </RouteErrorBoundary>
  );
}

function PublicRoutes() {
  return (
    <Layout>
      {/* Suspense sits inside Layout so the header/footer chrome stays put
          while a lazy page chunk loads. */}
      <RouteSuspense>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/honour-boards" component={HonourBoards} />
          <Route path="/players" component={Players} />
          <Route path="/players/:id" component={PlayerDetail} />
          <Route path="/people/:id" component={PersonDetail} />
          <Route path="/matches" component={Matches} />
          <Route path="/matches/:id" component={MatchDetail} />
          <Route path="/fixtures" component={FixturesResults} />
          <Route path="/grades" component={Grades} />
          <Route path="/grades/:grade" component={GradeLeaderboard} />
          <Route path="/records" component={Records} />
          <Route path="/premierships" component={Premierships} />
          <Route path="/compare" component={Compare} />
          <Route path="/stats/:id" component={StatDetail} />
          <Route path="/juniors" component={JuniorsDashboard} />
          <Route path="/juniors/matches" component={JuniorsMatches} />
          <Route path="/juniors/matches/:id" component={JuniorsMatchDetail} />
          <Route path="/juniors/fixtures" component={JuniorsFixtures} />
          <Route path="/juniors/fixtures/:id" component={JuniorsFixtureDetail} />
          <Route path="/juniors/premierships" component={JuniorsPremierships} />
          <Route path="/juniors/players" component={JuniorsPlayers} />
          <Route path="/juniors/players/:id" component={JuniorsPlayerDetail} />
          <Route path="/juniors/office-bearers" component={JuniorsOfficeBearers} />
          <Route path="/juniors/awards" component={JuniorsAwards} />
          <Route component={NotFound} />
        </Switch>
      </RouteSuspense>
    </Layout>
  );
}

/** A redirect that carries the query string along (e.g. `?matchId=` deep links). */
function RedirectKeepingQuery({ to }: { to: string }) {
  const search = useSearch();
  return <Redirect to={search ? `${to}?${search}` : to} />;
}

// The admin is its own full-screen app shell (sidebar + top bar), not a page
// inside the public site's header/footer chrome.
function AdminRoutes() {
  return (
    <>
      <AdminShell>
        <RouteSuspense>
          <Switch>
            <Route path="/admin" component={AdminHub} />
            <Route path="/admin/users" component={AdminUsers} />
            <Route path="/admin/selection" component={SelectionHub} />
            <Route path="/admin/availability" component={AdminAvailability} />

            {/* Trading cards moved from Settings into Social Media Studio; keep
                the old Settings URL working (must precede the settings group). */}

            {/* Card kind templates: starter proofs contact sheet (plan U10). */}
            <Route path="/admin/kind-templates/proofs" component={AdminStarterProofs} />

            {/* Admin menu consolidation (2026-10-19): tabs that moved group. These
                must precede the group routes, which would otherwise match the old
                path and fall back to the group's first tab. */}
            <Route path="/admin/people/stats">
              <RedirectKeepingQuery to="/admin/data" />
            </Route>
            <Route path="/admin/people/junior-scorecards">
              <RedirectKeepingQuery to="/admin/data/junior-scorecards" />
            </Route>
            <Route path="/admin/people/corrections">
              <RedirectKeepingQuery to="/admin/data/corrections" />
            </Route>
            <Route path="/admin/people/duplicates">
              <RedirectKeepingQuery to="/admin/data/duplicates" />
            </Route>
            <Route path="/admin/people/junior-fixtures">
              <RedirectKeepingQuery to="/admin/selection/junior-fixtures" />
            </Route>
            <Route path="/admin/honours/shirt-numbers">
              <RedirectKeepingQuery to="/admin/people/shirt-numbers" />
            </Route>
            {/* The junior shirt-number tab is now the Juniors section of Shirt numbers. */}
            <Route path="/admin/honours/junior-shirt-numbers">
              <Redirect to="/admin/people/shirt-numbers?section=juniors" />
            </Route>
            <Route path="/admin/people/junior-shirt-numbers">
              <Redirect to="/admin/people/shirt-numbers?section=juniors" />
            </Route>
            <Route path="/admin/honours/display">
              <RedirectKeepingQuery to="/admin/settings/display" />
            </Route>

            {/* Consolidated tabbed groups (each tab is a deep-linkable path). */}
            <Route path="/admin/import/:tab?" component={AdminImportGroup} />
            <Route path="/admin/selection/:tab" component={AdminSelectionGroup} />
            <Route path="/admin/data/:tab?" component={AdminDataGroup} />
            <Route path="/admin/social/:tab?" component={AdminSocialGroup} />
            <Route path="/admin/settings/:tab?" component={AdminSettingsGroup} />
            <Route path="/admin/people/:tab?" component={AdminPeopleGroup} />
            <Route path="/admin/honours/:tab?" component={AdminHonoursGroup} />

            {/* Back-compat: old flat admin URLs redirect to their new group+tab
                so existing bookmarks and in-app cross-links keep working. */}
            <Route path="/admin/stats">
              <Redirect to="/admin/data" />
            </Route>
            <Route path="/admin/players">
              <Redirect to="/admin/people/players" />
            </Route>
            <Route path="/admin/committee">
              <Redirect to="/admin/people/committee" />
            </Route>
            <Route path="/admin/captains">
              <Redirect to="/admin/people/captains" />
            </Route>
            <Route path="/admin/junior-committee">
              <Redirect to="/admin/people/junior-office-bearers" />
            </Route>
            <Route path="/admin/premierships">
              <Redirect to="/admin/honours/premierships" />
            </Route>
            <Route path="/admin/awards">
              <Redirect to="/admin/honours/awards" />
            </Route>
            <Route path="/admin/team-of-decade">
              <Redirect to="/admin/honours/team-of-decade" />
            </Route>
            <Route path="/admin/caps">
              <Redirect to="/admin/honours/caps" />
            </Route>
            <Route path="/admin/life-members">
              <Redirect to="/admin/honours/life-members" />
            </Route>
            <Route path="/admin/junior-premierships">
              <Redirect to="/admin/honours/junior-premierships" />
            </Route>
            <Route path="/admin/honour-boards">
              <Redirect to="/admin/settings/honour-boards" />
            </Route>
            <Route path="/admin/milestone-board">
              <Redirect to="/admin/settings/milestone-board" />
            </Route>
            <Route path="/admin/match-display">
              <Redirect to="/admin/settings/matches" />
            </Route>
            <Route path="/admin/records-display">
              <Redirect to="/admin/settings/records" />
            </Route>
            <Route path="/admin/junior-match-display">
              <Redirect to="/admin/settings/junior-matches" />
            </Route>
            <Route path="/admin/nav">
              <Redirect to="/admin/settings/nav" />
            </Route>

            <Route component={NotFound} />
          </Switch>
        </RouteSuspense>
      </AdminShell>
    </>
  );
}

function CaptainSelectionRoutes() {
  return (
    <Layout>
      <RouteSuspense>
        <CaptainSelectionHub />
      </RouteSuspense>
    </Layout>
  );
}

function CaptainRoutes() {
  return (
    <Layout>
      <RouteSuspense>
        <CaptainPage />
      </RouteSuspense>
    </Layout>
  );
}

/**
 * Gate admin-only public-chrome pages (honour display + kiosk). Non-admins are
 * redirected to the admin sign-in hub rather than shown the page.
 */
function AdminOnly({ children }: { children: ReactNode }) {
  const me = useCurrentAdmin();
  if (me.isLoading) {
    return <div className="p-8 text-sm text-muted-foreground">Loading…</div>;
  }
  if (!me.data) {
    return <Redirect to="/admin" />;
  }
  return <>{children}</>;
}

/**
 * Kiosk gate. A long-lived `?token=` (issued by an admin) lets a fixed clubroom
 * TV / Raspberry Pi load the rotation with no admin login; without a token the
 * page stays admin-only (used for the in-app admin preview).
 */
function KioskGate() {
  const hasToken = new URLSearchParams(window.location.search).has("token");
  if (hasToken) return <HonoursKiosk />;
  return (
    <AdminOnly>
      <HonoursKiosk />
    </AdminOnly>
  );
}

// Exported for tests (the harness-before-platform-gate regression). Not used by
// name elsewhere — App mounts it directly.
export function Router() {
  // On the apex/marketing host the brand request returns the platform marker; mount
  // the landing tree instead of any club app. Render nothing until the mode is known
  // so the club chrome never flashes on the apex.
  const platform = usePlatform();

  // The server-side render harness (/__card-render) is driven entirely by the
  // payload the renderer injects — it needs no platform/tenant brand data. Match
  // it BEFORE the platform-loading gate below: gating it behind usePlatform()'s
  // loading state let the headless renderer hang until the 30s waitForFunction
  // timeout whenever the brand request was slow in that (cookieless) context.
  const [isKioskFixture] = useRoute("/__kiosk-fixture");
  const [isCardRenderHarness] = useRoute("/__card-render");
  if (KioskFixtureHarness && isKioskFixture) {
    return (
      <RouteSuspense>
        <KioskFixtureHarness />
      </RouteSuspense>
    );
  }
  if (isCardRenderHarness) {
    return (
      <RouteSuspense>
        <CardRenderHarness />
      </RouteSuspense>
    );
  }

  if (platform.isLoading) return null;
  if (platform.isPlatform) return <LandingRoutes />;
  return (
    // Top-level boundary for the lazy full-screen/special routes (kiosk, honour
    // display, captain, card harness, admin reset). PublicRoutes/AdminRoutes
    // carry their own inner boundaries so the Layout chrome doesn't unmount.
    <RouteSuspense>
      <Switch>
        <Route path="/__card-render" component={CardRenderHarness} />
        {/* Short, easy-to-type clubroom-TV link. The token in the path gates it
            (the feed is validated server-side); kept alongside the legacy
            `/honours-display/kiosk?token=` form so older saved links still work. */}
        <Route path="/tv/:token">
          <HonoursKiosk />
        </Route>
        {/* The awards night show: the secret presenter link (no sign-in; the
            code in the path is checked server-side) and an admin rehearsal. */}
        <Route path="/present/:token">
          <AwardsNightShow />
        </Route>
        <Route path="/admin/awards-night/:id/rehearse">
          <AdminOnly>
            <AwardsNightShow />
          </AdminOnly>
        </Route>
        {/* The junior awards night (Phase 7): its own link and rehearsal. */}
        <Route path="/juniors/present/:token">
          <AwardsNightShow />
        </Route>
        <Route path="/admin/junior-awards-night/:id/rehearse">
          <AdminOnly>
            <AwardsNightShow />
          </AdminOnly>
        </Route>
        <Route path="/honours-display/kiosk">
          <KioskGate />
        </Route>
        {/* The settings page's live preview frame (fed unsaved settings by postMessage). */}
        <Route path="/honours-display/preview">
          <AdminOnly>
            <HonoursKioskPreview />
          </AdminOnly>
        </Route>
        <Route path="/honours-display">
          <Layout>
            <AdminOnly>
              <HonoursDisplay />
            </AdminOnly>
          </Layout>
        </Route>
        {/* Public reset/bootstrap landing — must precede the admin gate so an
            unauthenticated club admin can set their password from the emailed/handed
            link without hitting the sign-in wall. */}
        <Route path="/admin/reset" component={AdminReset} />
        {/* A player's or parent's personal availability link: no login, the
            token in the path is the credential (validated server-side). Short
            links (/a/r6/:token, /a/:token) and the older /availability/:token. */}
        <Route path={AVAILABILITY_LINK_ROUTES[0]} component={AvailabilityRespond} />
        <Route path={AVAILABILITY_LINK_ROUTES[1]} component={AvailabilityRespond} />
        <Route path={AVAILABILITY_LINK_ROUTES[2]} component={AvailabilityRespond} />
        {/* The Studio editor is its own full-screen app, outside the admin shell. */}
        <Route path="/admin/social/editor/:id">
          <AdminShell bare>
            <AdminStudioEditor />
          </AdminShell>
        </Route>
        {/* Template editor v2 (ADR-011 L5-B): one of the club's templates, by id. */}
        <Route path="/admin/social/template/:id">
          <AdminShell bare>
            <AdminTemplateEditor />
          </AdminShell>
        </Route>
        {/* One slide of a set draft in the card editor (New Studio, S8). */}
        <Route path="/admin/social/set/:id/slide">
          <AdminShell bare>
            <AdminSetSlideEditor />
          </AdminShell>
        </Route>
        {/* A carousel set draft in the same editor, slide by slide with its real data. */}
        <Route path="/admin/social/set/:id">
          <AdminShell bare>
            <AdminSetDraftEditor />
          </AdminShell>
        </Route>
        {/* A card kind's default template in the same editor, full-screen like the Studio editor. */}
        <Route path="/admin/social/templates/:kind">
          <AdminShell bare>
            <AdminKindTemplateEditor />
          </AdminShell>
        </Route>
        <Route path="/admin/*" component={AdminRoutes} />
        <Route path="/admin" component={AdminRoutes} />
        <Route path="/captain/selection" component={CaptainSelectionRoutes} />
        <Route path="/captain" component={CaptainRoutes} />
        <Route component={PublicRoutes} />
      </Switch>
    </RouteSuspense>
  );
}

function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <BrandProvider>
          <TooltipProvider>
            <ConfirmProvider>
              <WouterRouter base={import.meta.env.BASE_URL.replace(/\/$/, "")}>
                <Router />
              </WouterRouter>
              <Toaster />
              <SaveFilesDialog />
            </ConfirmProvider>
          </TooltipProvider>
        </BrandProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}

export default App;
