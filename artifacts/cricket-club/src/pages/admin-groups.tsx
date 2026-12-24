import { Redirect, useLocation, useSearch } from "wouter";
import { lazy, Suspense, type ReactNode } from "react";
import { LoadingState } from "@/components/data-states";
import { UnderlineTabs } from "@/components/broadcast";
import { useEntitlements, useNewStudio } from "@/lib/entitlements";
import { ADMIN_NAV, activeTab, groupTabs } from "@/lib/admin-nav";
const AdminSocial = lazy(() => import("@/pages/admin-social"));
const AdminSocialStudio = lazy(() => import("@/pages/admin-social-studio"));
const AdminSocialSettings = lazy(() => import("@/pages/admin-social-settings"));
const AdminTemplateLibrary = lazy(() => import("@/pages/admin-template-library"));
const AdminSocialCreate = lazy(() => import("@/pages/admin-social-create"));
const AdminSocialSets = lazy(() => import("@/pages/admin-social-sets"));
const AdminJuniorSocial = lazy(() => import("@/pages/admin-junior-social"));
const AdminSocialQueue = lazy(() => import("@/pages/admin-social-queue"));
const AdminSocialPlan = lazy(() => import("@/pages/admin-social-plan"));
const AdminSocialHomeV2 = lazy(() => import("@/pages/admin-social-home-v2"));
const AdminSocialCreateV2 = lazy(() => import("@/pages/admin-social-create-v2"));
const AdminSocialDesigns = lazy(() => import("@/pages/admin-social-designs"));
const AdminSocialPhotos = lazy(() => import("@/pages/admin-social-photos"));
const AdminSocialSettingsHub = lazy(() => import("@/pages/admin-social-settings-hub"));
const AdminPhotoLibrary = lazy(() => import("@/pages/admin-photo-library"));
const AdminJuniorPhotoLibrary = lazy(() => import("@/pages/admin-junior-photo-library"));
const AdminFixtures = lazy(() => import("@/pages/admin-fixtures"));
const AdminMatchDisplay = lazy(() => import("@/pages/admin-match-display"));
const AdminRecordsDisplay = lazy(() => import("@/pages/admin-records-display"));
const AdminHonourBoards = lazy(() => import("@/pages/admin-honour-boards"));
const AdminMilestoneBoard = lazy(() => import("@/pages/admin-milestone-board"));
const AdminJuniorMatchDisplay = lazy(() => import("@/pages/admin-junior-match-display"));
const AdminTourContent = lazy(() => import("@/pages/admin-tour-content"));
const AdminBranding = lazy(() => import("@/pages/admin-branding"));
const AdminNav = lazy(() => import("@/pages/admin-nav"));
const AdminPlayers = lazy(() => import("@/pages/admin-players"));
const AdminPlayerDuplicates = lazy(() => import("@/pages/admin-player-duplicates"));
const AdminCorrections = lazy(() => import("@/pages/admin-corrections"));
const AdminStats = lazy(() => import("@/pages/admin-stats"));
const AdminJuniorStats = lazy(() => import("@/pages/admin-junior-stats"));
const AdminJuniorPlayers = lazy(() => import("@/pages/admin-junior-players"));
const AdminJuniorFixtures = lazy(() => import("@/pages/admin-junior-fixtures"));
const AdminEmailLists = lazy(() => import("@/pages/admin-email-lists"));
const AdminCommittee = lazy(() => import("@/pages/admin-committee"));
const AdminCaptains = lazy(() => import("@/pages/admin-captains"));
const AdminJuniorCommittee = lazy(() => import("@/pages/admin-junior-committee"));
const AdminPeople = lazy(() => import("@/pages/admin-people"));
const AdminPremierships = lazy(() => import("@/pages/admin-premierships"));
const AdminAwards = lazy(() => import("@/pages/admin-awards"));
const AdminAwardsNight = lazy(() => import("@/pages/admin-awards-night"));
const AdminTeamOfDecade = lazy(() => import("@/pages/admin-team-of-decade"));
const AdminCaps = lazy(() => import("@/pages/admin-caps"));
const AdminShirtNumbers = lazy(() => import("@/pages/admin-shirt-numbers"));
const AdminLifeMembers = lazy(() => import("@/pages/admin-life-members"));
const AdminHatTricks = lazy(() => import("@/pages/admin-hat-tricks"));
const AdminJuniorPremierships = lazy(() => import("@/pages/admin-junior-premierships"));
const AdminJuniorAwards = lazy(() => import("@/pages/admin-junior-awards"));
const AdminJuniorAwardsNight = lazy(() => import("@/pages/admin-junior-awards-night"));
const AdminHonoursDisplay = lazy(() => import("@/pages/admin-honours-display"));
const AdminImport = lazy(() => import("@/pages/admin-import"));
const ShirtNumberImportPanel = lazy(() =>
  import("@/components/imports/shirt-number-import").then((m) => ({
    default: m.ShirtNumberImportPanel,
  })),
);
const SquadImportPanel = lazy(() =>
  import("@/components/imports/squad-import").then((m) => ({ default: m.SquadImportPanel })),
);

// Every tab page is a separate lazy chunk: opening one admin tab no longer
// downloads every admin page in a single bundle. Only the active tab's chunk
// loads.
//
// Shared tabbed page for an admin group. Titles, tabs, paths and plan gating
// come from lib/admin-nav.ts (the same source as the sidebar and breadcrumb);
// this module only maps each tab to its page. The active tab is driven by the
// URL, so each tab is deep-linkable, and only the active tab's panel mounts.
function AdminTabGroup({
  groupKey,
  pages,
}: {
  groupKey: string;
  pages: Record<string, ReactNode>;
}) {
  const [location, navigate] = useLocation();
  const search = useSearch();
  const entitlements = useEntitlements();
  const newStudio = useNewStudio();
  const group = ADMIN_NAV.find((g) => g.key === groupKey)!;
  // Drop tabs the tenant's plan doesn't include, so a deep-link to a locked
  // tab falls back to the first visible one. Hidden tabs still route (New
  // Studio keeps the old pages reachable) but stay off the tab bar.
  const routableTabs = groupTabs(group, { newStudio }).filter(
    (t) => !t.feature || entitlements[t.feature],
  );
  const visibleTabs = routableTabs.filter((t) => !t.hidden);
  const tab = activeTab(location, { ...group, tabs: routableTabs });

  if (
    tab?.redirect &&
    !(tab.redirectUnless && new URLSearchParams(search).has(tab.redirectUnless))
  ) {
    return <Redirect to={tab.redirect} replace />;
  }

  return (
    <div className="space-y-6">
      <header className="space-y-2">
        <h1 className="font-serif text-[40px] font-bold uppercase leading-none">{group.label}</h1>
        {group.description && (
          <p className="max-w-[70ch] text-[15px] text-muted-foreground">{group.description}</p>
        )}
      </header>
      {!tab ? (
        <p className="text-muted-foreground">Upgrade your plan to unlock these tools.</p>
      ) : (
        <div>
          <UnderlineTabs
            label={group.label}
            tabs={visibleTabs.map((t) => ({ value: t.value, label: t.label }))}
            value={tab.hidden ? "" : tab.value}
            onChange={(v) => {
              const next = visibleTabs.find((x) => x.value === v);
              if (next) navigate(next.path);
            }}
          />
          {/* Only the active tab mounts, so each page's queries fire only when opened. */}
          <div role="tabpanel" aria-label={tab.label} className="mt-6">
            <Suspense fallback={<LoadingState label="Loading…" />}>{pages[tab.value]}</Suspense>
          </div>
        </div>
      )}
    </div>
  );
}

export function AdminSocialGroup() {
  const newStudio = useNewStudio();
  return (
    <AdminTabGroup
      groupKey="social"
      pages={{
        studio: newStudio ? <AdminSocialHomeV2 /> : <AdminSocialStudio />,
        "template-library": <AdminTemplateLibrary />,
        plan: <AdminSocialPlan />,
        cards: <AdminSocial />,
        create: newStudio ? <AdminSocialCreateV2 /> : <AdminSocialCreate />,
        sets: <AdminSocialSets />,
        fixtures: <AdminFixtures />,
        juniors: <AdminJuniorSocial />,
        queue: <AdminSocialQueue />,
        // The same lists page as Selection Hub → Email lists: social lists live there too.
        "email-lists": <AdminEmailLists />,
        library: <AdminPhotoLibrary />,
        "junior-library": <AdminJuniorPhotoLibrary />,
        settings: newStudio ? <AdminSocialSettingsHub /> : <AdminSocialSettings />,
        // New Studio's own tabs (studio-create-consolidation); unreachable with the switch off.
        designs: <AdminSocialDesigns />,
        photos: <AdminSocialPhotos />,
      }}
    />
  );
}

export function AdminSettingsGroup() {
  return (
    <AdminTabGroup
      groupKey="settings"
      pages={{
        matches: <AdminMatchDisplay />,
        records: <AdminRecordsDisplay />,
        "honour-boards": <AdminHonourBoards />,
        "milestone-board": <AdminMilestoneBoard />,
        display: <AdminHonoursDisplay />,
        "junior-matches": <AdminJuniorMatchDisplay />,
        tour: <AdminTourContent />,
        nav: <AdminNav />,
        branding: <AdminBranding />,
      }}
    />
  );
}

export function AdminPeopleGroup() {
  return (
    <AdminTabGroup
      groupKey="people"
      pages={{
        players: <AdminPlayers />,
        "junior-players": <AdminJuniorPlayers />,
        "shirt-numbers": <AdminShirtNumbers />,
        committee: <AdminCommittee />,
        captains: <AdminCaptains />,
        "junior-office-bearers": <AdminJuniorCommittee />,
        "non-players": <AdminPeople />,
      }}
    />
  );
}

export function AdminHonoursGroup() {
  return (
    <AdminTabGroup
      groupKey="honours"
      pages={{
        premierships: <AdminPremierships />,
        awards: <AdminAwards />,
        "awards-night": <AdminAwardsNight />,
        "team-of-decade": <AdminTeamOfDecade />,
        caps: <AdminCaps />,
        "life-members": <AdminLifeMembers />,
        "hat-tricks": <AdminHatTricks />,
        "junior-premierships": <AdminJuniorPremierships />,
        "junior-awards": <AdminJuniorAwards />,
        "junior-awards-night": <AdminJuniorAwardsNight />,
      }}
    />
  );
}

export function AdminDataGroup() {
  return (
    <AdminTabGroup
      groupKey="data"
      pages={{
        stats: <AdminStats />,
        "junior-scorecards": <AdminJuniorStats />,
        corrections: <AdminCorrections />,
        duplicates: <AdminPlayerDuplicates />,
      }}
    />
  );
}

export function AdminImportGroup() {
  return (
    <AdminTabGroup
      groupKey="import"
      pages={{
        stats: <AdminImport />,
        squad: <SquadImportPanel />,
        "shirt-numbers": <ShirtNumberImportPanel />,
      }}
    />
  );
}

// The senior Selection Hub is its own full-width page at /admin/selection (App.tsx);
// this group renders only the other Selection tabs, with the shared tab bar.
export function AdminSelectionGroup() {
  return (
    <AdminTabGroup
      groupKey="selection"
      pages={{
        "junior-fixtures": <AdminJuniorFixtures />,
        "email-lists": <AdminEmailLists />,
      }}
    />
  );
}
