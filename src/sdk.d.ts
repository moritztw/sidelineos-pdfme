declare module '@sidelineos/plugin-sdk' {
  import type { ComponentType, ReactNode } from 'react';

  export type UnterstuetzteSprache = 'de' | 'en';
  export type PluginId = string;

  export type SpaceKind =
    | 'club'
    | 'department'
    | 'team'
    | 'unit'
    | 'event'
    | 'group'
    | 'project';

  export type SpaceRolle = 'SPACE_ADMIN' | 'STAFF' | 'MEMBER' | 'GUEST';
  export type SpaceStatus = 'ACTIVE' | 'ARCHIVED' | 'LOCKED';
  export type SpaceVisibility = 'private' | 'org' | 'public';
  export type SpaceJoinPolicy = 'invite_only' | 'approval' | 'open';
  export type SpaceStorageMode = 'own' | 'inherit_parent';
  export type MitgliedschaftStatus = 'ACTIVE' | 'PENDING' | 'SUSPENDED';

  export type PrincipalRef =
    | `user:${string}`
    | `space:${string}`
    | `space-role:${string}:${SpaceRolle}`;

  export type GrantPermission = 'read' | 'comment' | 'write';

  export type ScopeTyp = 'user' | 'space';
  export type PluginScopeEbene = 'user' | 'space' | 'global';
  export type SettingsPanelZiel = 'account' | 'space' | 'system';

  export type PluginCatalogCategory =
    | 'core'
    | 'dev'
    | 'tactics'
    | 'creation'
    | 'organisation'
    | 'community'
    | 'data';

  export type PluginNavigationSection =
    | 'overview'
    | 'organisation'
    | 'tactics'
    | 'creation'
    | 'members'
    | 'community'
    | 'tools';

  export interface ActiveScope {
    type: ScopeTyp;
    spaceId?: string;
  }

  export type NotificationPrioritaet = 'info' | 'warning' | 'urgent';

  export const SIDELINE_SDK_VERSION: '3.0';
  export type PluginSdkVersion = typeof SIDELINE_SDK_VERSION;

  export interface BenutzerKonto {
    uuid: string;
    benutzername: string;
    vollerName: string;
    email: string;
    istSysadmin: boolean;
    preferredLocale: UnterstuetzteSprache;
    preferredTheme?: string;
    actorUri?: string | null;
    homeInstance?: string | null;
    metadata: Record<string, unknown>;
    erstelltAm: string;
  }

  export interface SpaceKontext {
    id: string;
    parentSpaceId: string | null;
    rootSpaceId: string;
    depth: 0 | 1 | 2 | 3;
    slug: string;
    name: string;
    kind: SpaceKind;
    description: string;
    accentColor: string;
    visibility: SpaceVisibility;
    joinPolicy: SpaceJoinPolicy;
    memberListVisibility: 'members' | 'admins_only';
    status: SpaceStatus;
    lockOwnerNode?: string | null;
    lockExpiresAt?: string | null;
    inheritParentAdmins: boolean;
    storageMode: SpaceStorageMode;
    storageNodeId: string;
    storageQuotaBytes: number | null;
    storageUsedBytes: number;
    storageSoftLimitPercent: number;
    actorUri?: string | null;
    homeInstance?: string | null;
    metadata: Record<string, unknown>;
    createdAt: string;
  }

  export interface SpaceBreadcrumbEintrag {
    id: string;
    name: string;
    slug: string;
    kind: SpaceKind;
    depth: 0 | 1 | 2 | 3;
  }

  export interface MemberSpaceSummary {
    spaceId: string;
    parentSpaceId: string | null;
    rootSpaceId: string;
    depth: 0 | 1 | 2 | 3;
    slug: string;
    name: string;
    kind: SpaceKind;
    accentColor: string;
    status: SpaceStatus;
    effectiveRole: SpaceRolle;
    tags: string[];
  }

  export interface SpaceLockInfo {
    ownerNode: string;
    expiresAt: string | null;
  }

  export type SidelineCssToken =
    | '--sl-color-scheme'
    | '--sl-bg-canvas'
    | '--sl-bg-topbar'
    | '--sl-bg-surface'
    | '--sl-bg-elevated'
    | '--sl-border'
    | '--sl-border-strong'
    | '--sl-text-heading'
    | '--sl-text-primary'
    | '--sl-text-muted'
    | '--sl-text-subtle'
    | '--sl-accent'
    | '--sl-accent-hover'
    | '--sl-accent-contrast'
    | '--sl-danger'
    | '--sl-danger-text'
    | '--sl-success'
    | '--sl-success-text'
    | '--sl-warning-text';

  export interface PluginThemePreset {
    id: string;
    name: string;
    beschreibung?: string;
    colorScheme: 'dark' | 'light';
    tokens: Partial<Record<SidelineCssToken, string>>;
    overrideTeamAccent?: boolean;
  }

  export type PluginIconName =
    | 'film'
    | 'book-open'
    | 'clipboard-check'
    | 'layers'
    | 'puzzle'
    | 'users'
    | 'hard-drive'
    | 'mail'
    | 'store'
    | 'git-branch'
    | 'shield'
    | 'calendar'
    | 'bar-chart-3'
    | 'activity'
    | 'share-2'
    | 'clock'
    | 'file-text'
    | 'globe';

  export type StandardPluginPermission =
    | 'db:plugin-schema'
    | 'storage:user-rw'
    | 'storage:space-rw'
    | 'notifications:send'
    | 'notifications:channel'
    | 'share:public-links'
    | 'grants:manage'
    | 'metrics:emit'
    | 'theme:presets'
    | 'ui:home-widget'
    | 'ui:profile-tab'
    | 'ui:entity-slot'
    | 'ui:account-panel'
    | 'ui:space-panel'
    | 'ui:system-panel';

  export type PrivilegiertePluginPermission =
    | 'storage:provider'
    | 'storage:driver'
    | 'core:org-manage'
    | 'core:users-manage'
    | 'core:plugins-manage'
    | 'core:storage-quota-manage'
    | 'core:storage-nodes-manage'
    | 'core:analytics-read'
    | 'core:space-lock'
    | 'public:routes'
    | 'dev:git-install';

  export type PluginPermission = StandardPluginPermission | PrivilegiertePluginPermission;

  export const PRIVILEGIERTE_CAPABILITIES: readonly PrivilegiertePluginPermission[];
  export function istPrivilegierteCapability(
    permission: PluginPermission
  ): permission is PrivilegiertePluginPermission;

  export type PluginSurfaceTyp = 'app' | 'headless' | 'system';

  export interface PluginSidebarItem {
    id: string;
    label: string;
    routeSegment: string;
    requiredRoles?: SpaceRolle[];
    badgeKey?: string;
  }

  export interface PluginSidebarGroup {
    id: string;
    label: string;
    items: PluginSidebarItem[];
  }

  export interface PluginSettingsPanelDef {
    id: string;
    target: SettingsPanelZiel;
    group: string;
    label: string;
    routeSegment: string;
    requiredRoles?: SpaceRolle[];
  }

  export interface PluginEntitySlotDef {
    id: string;
    targetEntityType: string;
    label: string;
    labelEn?: string;
    order?: number;
    placement?: 'tab' | 'card';
  }

  export interface PluginEntityRouteDef {
    entityType: string;
    routePattern: string;
    label?: string;
  }

  export interface PluginPublicRouteDef {
    id: string;
    path: string;
    label?: string;
  }

  export interface PluginGuestRouteDef {
    enabled: boolean;
    label?: string;
  }

  export interface PluginHomeWidgetDef {
    id: string;
    label: string;
    scopes?: PluginScopeEbene[];
    order?: number;
  }

  export interface PluginProfileTabDef {
    id: string;
    label: string;
    order?: number;
  }

  export interface PluginNavigationManifest {
    surface: PluginSurfaceTyp;
    scopes: PluginScopeEbene[];
    section?: PluginNavigationSection;
    order?: number;
    sidebarGroups?: PluginSidebarGroup[];
    settingsPanels?: PluginSettingsPanelDef[];
    defaultSidebarCollapsed?: boolean;
    layout?: 'standard' | 'wide';
  }

  export interface PluginManifest {
    id: PluginId;
    name: string;
    kurzbeschreibung: string;
    version: string;
    sdkVersion: PluginSdkVersion;
    minCoreVersion: string;
    catalogCategory: PluginCatalogCategory;
    icon: PluginIconName;
    permissions: PluginPermission[];
    navigation: PluginNavigationManifest;
    storagePrefix?: string;
    repositoryUrl?: string;
    author?: string;
    themes?: PluginThemePreset[];
    widgets?: PluginHomeWidgetDef[];
    profileTabs?: PluginProfileTabDef[];
    entitySlots?: PluginEntitySlotDef[];
    entityRoutes?: PluginEntityRouteDef[];
    publicRoutes?: PluginPublicRouteDef[];
    guestRoute?: PluginGuestRouteDef;
  }

  export interface StorageMultipartPartRef {
    partNumber: number;
    etag: string;
  }

  export interface StoragePresignUploadParams {
    objectPath: string;
    contentType?: string;
    fileSizeBytes?: number;
    expiresInSeconds?: number;
  }

  export interface StoragePresignDownloadParams {
    objectPath: string;
    expiresInSeconds?: number;
  }

  export interface PluginStorageScope {
    readonly prefix: string;
    getSignedUploadUrl(
      params: StoragePresignUploadParams
    ): Promise<{ url: string; key: string; expiresIn: number }>;
    getSignedDownloadUrl(
      params: StoragePresignDownloadParams
    ): Promise<{ url: string; key: string; expiresIn: number }>;
    initiateMultipartUpload(params: {
      objectPath: string;
      contentType?: string;
      fileSizeBytes?: number;
    }): Promise<{ uploadId: string; key: string; maxFileSizeBytes: number }>;
    getSignedMultipartPartUrl(params: {
      objectPath: string;
      uploadId: string;
      partNumber: number;
      expiresInSeconds?: number;
    }): Promise<{ url: string; key: string; partNumber: number; expiresIn: number }>;
    completeMultipartUpload(params: {
      objectPath: string;
      uploadId: string;
      parts: StorageMultipartPartRef[];
    }): Promise<{ key: string; etag?: string; location?: string }>;
    abortMultipartUpload(params: { objectPath: string; uploadId: string }): Promise<void>;
    deleteObject(objectPath: string, estimatedBytes?: number): Promise<void>;
  }

  export interface ResourceGrantRecord {
    id: string;
    pluginId: PluginId;
    resourceType: string;
    resourceId: string;
    ownerPrincipal: PrincipalRef;
    granteePrincipal: PrincipalRef;
    permission: GrantPermission;
    grantedBy: string | null;
    expiresAt: string | null;
    createdAt: string;
  }

  export interface PluginGrantsScope {
    grant(input: {
      resourceType: string;
      resourceId: string;
      grantee: PrincipalRef;
      permission?: GrantPermission;
      expiresAt?: string | null;
    }): Promise<ResourceGrantRecord>;
    revoke(input: {
      resourceType: string;
      resourceId: string;
      grantee: PrincipalRef;
    }): Promise<boolean>;
    listForResource(resourceType: string, resourceId: string): Promise<ResourceGrantRecord[]>;
    listAccessibleForCurrentUser(resourceType?: string): Promise<ResourceGrantRecord[]>;
    canCurrentUserAccess(
      resourceType: string,
      resourceId: string,
      minPermission?: GrantPermission
    ): Promise<boolean>;
  }

  export interface PluginMetricsScope {
    increment(metricKey: string, amount?: number): Promise<void>;
  }

  export interface PluginSearchResultItem {
    id: string;
    entityType: string;
    title: string;
    subtitle?: string;
    uri: string;
    spaceId?: string | null;
    badge?: string;
  }

  export interface PluginLaufzeitKontext {
    pluginId: PluginId;
    activeScope: ActiveScope;
    space: SpaceKontext | null;
    spaceBreadcrumbs: SpaceBreadcrumbEintrag[];
    effectiveRole: SpaceRolle | null;
    user: BenutzerKonto;
    userTags: string[];
    memberSpaces: readonly MemberSpaceSummary[];
    isReadOnly: boolean;
    lockInfo?: SpaceLockInfo | null;
    activeView: string;
    navigateToView: (routeSegment: string) => void;
    locale: UnterstuetzteSprache;
    apiBaseUrl: string;
    apiFetch: (subPfad: string, init?: RequestInit) => Promise<Response>;
    renderEntitySlots?: (params: {
      entityType: string;
      entityUri: string;
      entityMeta?: Record<string, unknown>;
      placement?: 'tab' | 'card';
    }) => ReactNode;
  }

  export interface PluginAnsichtProps {
    ctx: PluginLaufzeitKontext;
  }

  export interface PluginSettingsPanelProps {
    panelId: string;
    target: SettingsPanelZiel;
    space: SpaceKontext | null;
    spaceBreadcrumbs?: SpaceBreadcrumbEintrag[];
    effectiveRole?: SpaceRolle | null;
    memberSpaces?: readonly MemberSpaceSummary[];
    isReadOnly?: boolean;
    lockInfo?: SpaceLockInfo | null;
    user: BenutzerKonto;
    locale: UnterstuetzteSprache;
    apiFetch: (subPfad: string, init?: RequestInit) => Promise<Response>;
    onContextRefresh: () => Promise<void>;
  }

  export interface PluginEntitySlotProps {
    slotId: string;
    entityType: string;
    entityUri: string;
    entityMeta?: Record<string, unknown>;
    ctx: PluginLaufzeitKontext;
  }

  export interface PluginGuestViewProps {
    pluginId: PluginId;
    token: string;
    subPath: string;
    locale: UnterstuetzteSprache;
    guestApiFetch: (subPfad: string, init?: RequestInit) => Promise<Response>;
  }

  export interface SidelinePlugin {
    manifest: PluginManifest;
    HauptAnsicht?: ComponentType<PluginAnsichtProps>;
    OeffentlicheAnsicht?: ComponentType<{ token: string; locale: UnterstuetzteSprache }>;
    EntitySlot?: ComponentType<PluginEntitySlotProps>;
    GuestAnsicht?: ComponentType<PluginGuestViewProps>;
    SettingsPanel?: ComponentType<PluginSettingsPanelProps>;
  }

  export interface PluginSqlMigration {
    name: string;
    sql: string;
  }

  export interface PluginDbScope {
    readonly schemaName: string;
    query<T = Record<string, unknown>>(
      sql: string,
      params?: unknown[]
    ): Promise<{ rows: T[]; rowCount: number }>;
  }

  export interface PluginBackendAnfrage {
    method: string;
    path: string;
    scope: 'user' | 'space' | 'system';
    params: Record<string, string>;
    query: Record<string, unknown>;
    body: unknown;
  }

  export interface PluginBackendAntwort {
    status: number;
    body: unknown;
  }

  export interface PluginBackendKontext {
    pluginId: PluginId;
    manifest: PluginManifest;
    db: PluginDbScope;
    storage?: PluginStorageScope;
    grants?: PluginGrantsScope;
    metrics?: PluginMetricsScope;
    user: BenutzerKonto;
    locale: UnterstuetzteSprache;
    activeScope: ActiveScope;
    space: SpaceKontext | null;
    spaceBreadcrumbs: SpaceBreadcrumbEintrag[];
    effectiveRole: SpaceRolle | null;
    userTags: string[];
    memberSpaces: readonly MemberSpaceSummary[];
    isReadOnly: boolean;
    lockInfo?: SpaceLockInfo | null;
    hasPermission(permission: PluginPermission): boolean;
    hasApprovedCapability(capability: PrivilegiertePluginPermission): boolean;
  }

  export interface PluginPublicKontext {
    pluginId: PluginId;
    manifest: PluginManifest;
    getSignedDownloadUrlForSpace?: (params: {
      spaceId: string;
      objectPath: string;
      expiresInSeconds?: number;
    }) => Promise<{ url: string; key: string; expiresIn: number }>;
    getSignedDownloadUrlForUser?: (params: {
      userUuid: string;
      objectPath: string;
      expiresInSeconds?: number;
    }) => Promise<{ url: string; key: string; expiresIn: number }>;
  }

  export interface SidelineBackendPlugin {
    manifest: PluginManifest;
    migrations?: PluginSqlMigration[];
    handleRequest?: (
      req: PluginBackendAnfrage,
      ctx: PluginBackendKontext
    ) => Promise<PluginBackendAntwort>;
    handlePublicRequest?: (
      req: Omit<PluginBackendAnfrage, 'params' | 'scope'>,
      db: PluginDbScope,
      publicCtx: PluginPublicKontext
    ) => Promise<PluginBackendAntwort>;
    searchEntities?: (
      query: string,
      ctx: {
        pluginId: PluginId;
        manifest: PluginManifest;
        db: PluginDbScope;
        user: BenutzerKonto;
        activeScope: ActiveScope;
        space: SpaceKontext | null;
        memberSpaces: readonly MemberSpaceSummary[];
        grants?: PluginGrantsScope;
      }
    ) => Promise<readonly PluginSearchResultItem[]>;
  }

  export function definierePlugin(plugin: SidelinePlugin): SidelinePlugin;
  export function definiereBackendPlugin(plugin: SidelineBackendPlugin): SidelineBackendPlugin;
}
