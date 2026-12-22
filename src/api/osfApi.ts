import { execFileSync } from 'child_process';

import * as settings from '../../config/settings';
import { createAddonSession, createSession, OsfApiError, OsfSession } from './session';
import { APIRequestContext, expect } from '@playwright/test';
 
export type AnalyticsTimespan = 'week' | 'fortnight' | 'month';


export interface OsfUser {
  id: string;
  raw: any;
  nodesUrl: string;
}

export interface OsfProject {
  id: string;
  raw: any;
  delete: () => Promise<void>;
}

function toProject(session: OsfSession, raw: any): OsfProject {
  return {
    id: raw.id,
    raw,
    delete: () => session.delete(`/v2/nodes/${raw.id}/`),
  };
}

export async function currentUser(session: OsfSession): Promise<OsfUser> {
  const data = await session.get('/v2/users/me/');
  return {
    id: data.data.id,
    raw: data.data,
    nodesUrl: data.data.relationships.nodes.links.related.href,
  };
}

export async function getNode(
  session: OsfSession,
  nodeId: string | null = settings.PREFERRED_NODE
): Promise<OsfProject> {
  if (!nodeId) {
    throw new Error('getNode requires a nodeId (PREFERRED_NODE is not set).');
  }
  const data = await session.get(`/v2/nodes/${nodeId}/`).catch((error: unknown) => {
    if (nodeId === settings.PREFERRED_NODE && error instanceof OsfApiError && error.status === 404) {
      throw new Error(
        `PREFERRED_NODE (${nodeId}) does not exist on ${settings.DOMAIN}. Node ids are ` +
          `per environment: set PREFERRED_NODE_${settings.DOMAIN.toUpperCase()} to a ` +
          `project of USER_ONE's on ${settings.DOMAIN}.`
      );
    }
    throw error;
  });
  return toProject(session, data.data);
}

export interface CreateProjectOptions {
  title?: string;
  tags?: string[];
  description?: string;
  public?: boolean;
}

export async function createProject(
  session: OsfSession,
  options: CreateProjectOptions = {}
): Promise<OsfProject> {
  const { title = 'osf selenium test', description, public: isPublic } = options;
  const tags = options.tags ?? ['qatest', process.env.PYTEST_CURRENT_TEST ?? 'playwright'];

  const attributes: Record<string, unknown> = { title, tags, category: '' };
  if (description !== undefined) attributes.description = description;
  if (isPublic !== undefined) attributes.public = isPublic;

  const data = await session.post('/v2/nodes/', {
    data: { type: 'nodes', attributes },
  });
  return toProject(session, data.data);
}

export async function deleteAllUserProjects(
  session: OsfSession,
  user?: OsfUser
): Promise<void> {
  const owner = user ?? (await currentUser(session));

  let data: any | undefined;
  let lastError: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      data = await session.get(owner.nodesUrl);
      break;
    } catch (error) {
      lastError = error;
      if (error instanceof OsfApiError && error.status === 502) {
        continue;
      }
      throw error;
    }
  }
  if (!data) {
    throw lastError instanceof Error ? lastError : new Error('API not responding. Giving up.');
  }

  const failures: Array<[string, unknown]> = [];
  for (const node of data.data) {
    if (node.id === settings.PREFERRED_NODE) continue;
    try {
      await session.delete(`/v2/nodes/${node.id}/`);
    } catch (error) {
      failures.push([node.id, error]);
    }
  }
  if (failures.length) {
    const message = failures
      .map(([id, error]) => `node '${id}' errored with exception: '${error}'`)
      .join('\n');
    // eslint-disable-next-line no-console
    console.error(message);
  }
}

export async function waffledPages(session: OsfSession): Promise<string[]> {
  const data = await session.get('/v2/_waffle/');
  return data.data
    .filter((page: any) => page.attributes.active)
    .map((page: any) => page.attributes.name);
}

export async function uploadFakeFile(
  session: OsfSession,
  node?: OsfProject,
  name = 'osf selenium test file for testing because its fake.txt',
  uploadUrl?: string,
  provider = 'osfstorage'
): Promise<{ name: string; metadata: any }> {
  let url = uploadUrl;
  if (!url) {
    if (!node) {
      throw new Error('Node must not be undefined when upload URL is not set.');
    }
    url = `${settings.FILE_DOMAIN}/v1/resources/${node.id}/providers/${provider}/`;
  }
  const metadata = await session.put(url, {}, { kind: 'file', name });
  return { name, metadata };
}

export async function getExistingFile(
  session: OsfSession,
  nodeId: string | null = settings.PREFERRED_NODE
): Promise<string> {
  const node = await getNode(session, nodeId);
  const filesUrl = node.raw.relationships.files.links.related.href;
  const data = await session.get(`${filesUrl}osfstorage/`);
  const files = data.data;
  if (files && files.length) {
    return files[0].attributes.name;
  }
  return (await uploadFakeFile(session, node)).name;
}

export async function updateCustomProjectMetadata(
  session: OsfSession,
  nodeId: string
): Promise<void> {
  await session.put(`v2/custom_item_metadata_records/${nodeId}/`, {
    data: {
      id: nodeId,
      type: 'custom-item-metadata-records',
      attributes: {
        language: 'eng',
        resource_type_general: 'Collection',
      },
    },
  });
}

export interface LicenseData {
  licenseId: string;
  requiredFields: string[];
}

export async function getLicenseDataForProvider(
  session: OsfSession,
  {
    licenseName = 'CC0 1.0 Universal',
  }: { providerType?: string; providerId?: string; licenseName?: string } = {}
): Promise<LicenseData> {
  const data = await session.get('v2/licenses/', { 'page[size]': 30 });
  const license = data.data.find((item: any) => item.attributes.name === licenseName);
  if (!license) {
    throw new Error(`License not found: ${licenseName}`);
  }
  return {
    licenseId: license.id,
    requiredFields: license.attributes.required_fields,
  };
}

export async function updateNodeLicense(
  session: OsfSession,
  nodeId: string,
  licenseId: string,
  copyrightHolders: string[] = [],
  year = 2023
): Promise<void> {
  await session.patch(`/v2/nodes/${nodeId}/`, {
    data: {
      type: 'nodes',
      id: nodeId,
      attributes: {
        node_license: {
          copyright_holders: copyrightHolders,
          year,
        },
      },
      relationships: {
        license: { data: { type: 'licenses', id: licenseId } },
      },
    },
  });
}

export async function getUserGuid(
  session: OsfSession,
  userName: string
): Promise<string | undefined> {
  // Filter server-side: paging through every user (10 a page) took minutes on uat1
  // (~2,800 users) and timed tests out. `filter[full_name]` is a substring match, so
  // the exact comparison below still picks the right user.
  let url: string | undefined = `/v2/users/?filter[full_name]=${encodeURIComponent(userName)}`;
  while (url) {
    const data: any = await session.get(url);
    const users = data.data ?? [];
    const match = users.find((u: any) => u.attributes.full_name === userName);
    if (match) return match.id;
    url = data.links?.next ?? undefined;
  }
  return undefined;
}

export async function updateProjectWithContributors(
  session: OsfSession,
  nodeId: string,
  userName = 'OSF Runscope Admin'
): Promise<void> {
  const userId = await getUserGuid(session, userName);
  await session.post(`/v2/nodes/${nodeId}/contributors/`, {
    data: {
      type: 'contributors',
      attributes: { permission: 'write', bibliographic: true },
      relationships: {
        users: { data: { type: 'users', id: userId } },
      },
    },
  });
}

export async function updateProjectWithAffiliations(
  session: OsfSession,
  nodeId: string,
  institutionId = 'google'
): Promise<void> {
  await session.patch(`/v2/nodes/${nodeId}/relationships/institutions/`, {
    data: [{ id: institutionId, type: 'institutions' }],
  });
}

export async function getSubjectId(
  session: OsfSession,
  subjectName = 'Engineering'
): Promise<string | undefined> {
  const data = await session.get('v2/subjects/', { 'page[size]': 1000 });
  const match = data.data.find((subject: any) => subject.attributes.text === subjectName);
  return match?.id;
}

export async function updateProjectWithSubjects(
  session: OsfSession,
  nodeId: string,
  subjectName = 'Engineering'
): Promise<void> {
  const subjectId = await getSubjectId(session, subjectName);
  await session.patch(`/v2/nodes/${nodeId}/relationships/subjects/`, {
    data: [{ id: subjectId, type: 'subjects' }],
  });
}

export async function updateProjectWithTags(
  session: OsfSession,
  nodeId: string,
  tagsList: string[] = ['selenium', 'automation test']
): Promise<void> {
  await session.patch(`/v2/nodes/${nodeId}/`, {
    data: {
      id: nodeId,
      type: 'nodes',
      attributes: { tags: tagsList },
    },
  });
}

/**
 * Below: functions ported for `tests/test_user.py` (settings/profile, developer
 * apps, personal access tokens, and citation/link addon connection flows).
 */

export async function getUserRegionName(
  session: OsfSession,
  user?: OsfUser
): Promise<string> {
  const resolvedUser = user ?? (await currentUser(session));
  const regionUrl = resolvedUser.raw.relationships.default_region.links.related.href;
  const data = await session.get(regionUrl);
  return data.data.attributes.name;
}

export async function getRegionsData(session: OsfSession): Promise<any[]> {
  const data = await session.get('/v2/regions/');
  return data.data;
}

export interface CreateDeveloperAppOptions {
  name?: string;
  description?: string;
  homeUrl?: string;
  callbackUrl?: string;
}

export async function createUserDeveloperApp(
  session: OsfSession,
  options: CreateDeveloperAppOptions = {}
): Promise<string | null> {
  const {
    name = 'OSF Test Dev App',
    description,
    homeUrl = settings.OSF_HOME,
    callbackUrl = settings.OSF_HOME,
  } = options;
  const data = await session.post('/v2/applications/', {
    data: {
      type: 'applications',
      attributes: {
        name,
        description,
        home_url: homeUrl,
        callback_url: callbackUrl,
      },
    },
  });
  return data?.data?.id ?? null;
}

export async function deleteUserDeveloperApp(
  session: OsfSession,
  appId: string
): Promise<void> {
  await session.delete(`/v2/applications/${appId}/`);
}

export async function getUserDeveloperAppData(
  session: OsfSession,
  appId: string
): Promise<any | null> {
  const data = await session.get(`/v2/applications/${appId}/`);
  return data.data ?? null;
}

export interface PersonalAccessToken {
  publicId: string;
  tokenId: string;
}

export async function createPersonalAccessToken(
  session: OsfSession,
  name = 'OSF Test PAT',
  scopes = 'osf.nodes.full_read'
): Promise<PersonalAccessToken | null> {
  const data = await session.post('/v2/tokens/', {
    data: {
      type: 'tokens',
      attributes: { name, scopes },
    },
  });
  if (!data) return null;
  return { publicId: data.data.id, tokenId: data.data.attributes.token_id };
}

export async function getTokenId(
  session: OsfSession,
  tokenName: string
): Promise<string | undefined> {
  const data = await session.get('/v2/tokens/');
  return data.data.find((token: any) => token.attributes.name === tokenName)?.id;
}

export async function deletePersonalAccessToken(
  session: OsfSession,
  tokenId: string
): Promise<void> {
  await session.delete(`/v2/tokens/${tokenId}/`);
}

export async function getUserPatData(
  session: OsfSession,
  tokenId: string
): Promise<any | null> {
  const data = await session.get(`/v2/tokens/${tokenId}/`);
  return data.data ?? null;
}

/**
 * Addon-domain lookups (ADDON_DOMAIN, Bearer auth) below. Each opens its own
 * short-lived addon session and disposes it before returning, matching the
 * per-call `get_addon_session()` pattern in osf_api.py while making disposal
 * explicit (Playwright request contexts, unlike `requests.Session`, need it).
 * Python's `get_external_storage_addons(session)` etc. accepted an unused
 * `session` param (the OSF API session) that the function body never referenced -
 * dropped here since it truly does nothing.
 */


async function listAddonDisplayNames(path: string): Promise<string[]> {
  const addonSession = await createAddonSession();
  try {
    const data = await addonSession.get(path);
    return data.data.map((addon: any) => addon.attributes.display_name);
  } finally {
    await addonSession.dispose();
  }
}

/** Function to get all the storage addons configured for the environment. */
export async function getExternalStorageAddons(_session?: unknown): Promise<string[]> {
  return listAddonDisplayNames('/v1/external-storage-services');
}

export function getExternalCitationAddons(): Promise<string[]> {
  return listAddonDisplayNames('/v1/external-citation-services');
}

export function getExternalLinkedServices(): Promise<string[]> {
  return listAddonDisplayNames('/v1/external-link-services');
}

export async function getCitationAddonServiceId(
  provider: string
): Promise<string | undefined> {
  const addonSession = await createAddonSession();
  try {
    const data = await addonSession.get('/v1/external-citation-services');
    return data.data.find(
      (addon: any) => addon.attributes.display_name.toLowerCase() === provider
    )?.id;
  } finally {
    await addonSession.dispose();
  }
}

export async function getLinkServiceServiceId(
  provider: string
): Promise<string | undefined> {
  const addonSession = await createAddonSession();
  try {
    const data = await addonSession.get('/v1/external-link-services');
    return data.data.find(
      (addon: any) => addon.attributes.display_name.toLowerCase() === provider
    )?.id;
  } finally {
    await addonSession.dispose();
  }
}

export async function getUserReferenceId(
  addonSession: OsfSession,
  userId: string,
  currentUrl: string
): Promise<string> {
  const userUri = `${currentUrl}/${userId}`;
  const data = await addonSession.get('/v1/user-references', {
    'filter[user_uri]': userUri,
  });
  return data.data[0].id;
}

export async function getCitationUserAddon(
  session: OsfSession,
  provider: string,
  currentUrl: string,
  user?: OsfUser
): Promise<string | undefined> {
  const resolvedUser = user ?? (await currentUser(session));
  const addonSession = await createAddonSession();
  try {
    const userReferenceId = await getUserReferenceId(addonSession, resolvedUser.id, currentUrl);
    const data = await addonSession.get(
      `/v1/user-references/${userReferenceId}/authorized_citation_accounts`
    );
    return data.data.find(
      (service: any) =>
        service.attributes.display_name.replace(/ /g, '').toLowerCase() === provider
    )?.id;
  } finally {
    await addonSession.dispose();
  }
}

export async function getUserLinkedService(
  session: OsfSession,
  provider: string,
  currentUrl: string,
  user?: OsfUser
): Promise<string | undefined> {
  const resolvedUser = user ?? (await currentUser(session));
  const addonSession = await createAddonSession();
  try {
    const userReferenceId = await getUserReferenceId(addonSession, resolvedUser.id, currentUrl);
    const data = await addonSession.get(
      `/v1/user-references/${userReferenceId}/authorized_link_accounts`
    );
    return data.data.find(
      (service: any) =>
        service.attributes.display_name.replace(/ /g, '').toLowerCase() === provider
    )?.id;
  } finally {
    await addonSession.dispose();
  }
}

export async function connectUserCitationAddon(
  session: OsfSession,
  provider: string,
  currentUrl: string,
  user?: OsfUser
): Promise<void> {
  const resolvedUser = user ?? (await currentUser(session));
  const serviceId = await getCitationAddonServiceId(provider);
  const accountId = await getCitationUserAddon(session, provider, currentUrl, resolvedUser);
  const addonSession = await createAddonSession();
  try {
    await addonSession.post('/v1/authorized-citation-accounts/?include=external-citation-service', {
      data: {
        id: serviceId,
        type: 'authorized-citation-accounts',
        attributes: {
          display_name: provider,
          authorized_capabilities: ['ACCESS', 'UPDATE'],
        },
        relationships: {
          account_owner: { data: { type: 'user-references', id: accountId } },
          external_citation_service: {
            data: { type: 'external-citation-services', id: serviceId },
          },
        },
      },
    });
  } finally {
    await addonSession.dispose();
  }
}

export async function connectUserLinkService(
  session: OsfSession,
  provider: string,
  currentUrl: string,
  apiBaseUrl: string,
  accessToken: string,
  user?: OsfUser
): Promise<void> {
  const resolvedUser = user ?? (await currentUser(session));
  const serviceId = await getLinkServiceServiceId(provider);
  const accountId = await getUserLinkedService(session, provider, currentUrl, resolvedUser);
  const addonSession = await createAddonSession();
  try {
    await addonSession.post('/v1/authorized-link-accounts/?include=external-link-service', {
      data: {
        id: serviceId,
        type: 'authorized-link-accounts',
        attributes: {
          display_name: provider,
          credentials_available: false,
          authorized_capabilities: ['ACCESS', 'UPDATE'],
          api_base_url: apiBaseUrl,
          credentials: { access_token: accessToken },
        },
        relationships: {
          account_owner: { data: { type: 'user-references', id: accountId } },
          external_link_service: { data: { type: 'external-link-services', id: serviceId } },
        },
      },
    });
  } finally {
    await addonSession.dispose();
  }
}

export async function updateUserEmployment(
  session: OsfSession,
  userName: string
): Promise<any> {
  const userGuid = await getUserGuid(session, userName);
  return session.patch(`/v2/users/${userGuid}/`, {
    data: {
      id: userGuid,
      type: 'users',
      attributes: {
        employment: [
          {
            title: '111222 Test employ123',
            department: '',
            institution: 'QA institution',
            startYear: 2026,
            startMonth: 1,
            endYear: 2026,
            endMonth: 5,
            ongoing: false,
          },
        ],
      },
    },
  });
}

export async function updateUserEducation(
  session: OsfSession,
  userName: string
): Promise<any> {
  const userGuid = await getUserGuid(session, userName);
  return session.patch(`/v2/users/${userGuid}/`, {
    data: {
      id: userGuid,
      type: 'users',
      attributes: {
        education: [
          {
            degree: '',
            department: 'AQA department',
            institution: 'AQA education',
            startYear: 2026,
            startMonth: 1,
            endYear: 2026,
            endMonth: 5,
            ongoing: false,
          },
        ],
      },
    },
  });
}

/** Port of `update_user_social` - clears every social field back out for the given user. */
export async function updateUserSocial(session: OsfSession, userName: string): Promise<void> {
  const userGuid = await getUserGuid(session, userName);
  await session.patch(`/v2/users/${userGuid}/`, {
    data: {
      id: userGuid,
      type: 'users',
      attributes: {
        social: {
          researcherId: '',
          linkedIn: [],
          twitter: [],
          github: [],
          impactStory: '',
          scholar: '',
          profileWebsites: [],
          baiduScholar: '',
          researchGate: '',
          ssrn: '',
          academiaInstitution: '',
          academiaProfileID: '',
        },
      },
    },
  });
}

/** Port of `get_user_details`. */
export async function getUserDetails(session: OsfSession, userName: string): Promise<any> {
  const userGuid = await getUserGuid(session, userName);
  return session.get(`/v2/users/${userGuid}/`);
}

/**
 * Below: functions ported for `tests/test_registration_sidebar.py`. Several of the
 * Python originals open their own `client.Session(auth=(REGISTRATIONS_USER, ...))`
 * rather than taking the caller's session - ported the same way via a dedicated
 * `registrationsSession()` helper, since the fixture registrations these operate on
 * are only writable by that user.
 */

let cachedRegistrationsSession: Promise<OsfSession> | undefined;

/** One shared REGISTRATIONS_USER-authenticated session, lazily created and reused. */
function registrationsSession(): Promise<OsfSession> {
  if (!cachedRegistrationsSession) {
    cachedRegistrationsSession = createSession(
      settings.REGISTRATIONS_USER,
      settings.REGISTRATIONS_USER_PASSWORD
    );
  }
  return cachedRegistrationsSession;
}

/** Port of `get_most_recent_registration_node_id`. */
export async function getMostRecentRegistrationNodeId(
  session: OsfSession
): Promise<string | null> {
  const data = await session.get('/v2/registrations/');
  const match = (data.data as any[]).find(
    (registration) =>
      registration.attributes.public &&
      registration.attributes.revision_state === 'approved' &&
      !registration.attributes.withdrawn
  );
  return match?.id ?? null;
}

/** Port of `get_registration_by_title`. */
export async function getRegistrationByTitle(title: string): Promise<string | null> {
  const session = await registrationsSession();
  const data = await session.get('/v2/registrations/', { 'filter[title]': title });
  return data.data?.[0]?.id ?? null;
}

/** Port of `get_registration_resource_id` - the most recent resource added today. */
export async function getRegistrationResourceId(
  registrationId: string
): Promise<string | null> {
  const session = await registrationsSession();
  const data = await session.get(`/v2/registrations/${registrationId}/resources/`);
  const today = new Date().toISOString().slice(0, 10);
  const match = (data.data as any[])?.find((resource: any) =>
    resource.attributes.date_created.includes(today)
  );
  return match?.id ?? null;
}

/**
 * Deletes every resource (output) on the registration, not only today's as the
 * Python `delete_registration_resource` did. Resources leaked by a failed run on an
 * earlier day otherwise stay on the shared fixture registration for good: they add
 * extra Edit/Delete buttons to the outputs dialog, and a leftover with the same PID
 * and type makes the next create fail with "A Resource with the provided PID and
 * Resource Type already exists".
 */
export async function deleteRegistrationResource(registrationId: string): Promise<void> {
  const session = await registrationsSession();
  const data = await session.get(`/v2/registrations/${registrationId}/resources/`, {
    'page[size]': '100',
  });
  for (const resource of (data.data as any[]) ?? []) {
    await session.delete(`/v2/resources/${resource.id}/`);
  }
}

/** Port of `create_registration_resource`. */
export async function createRegistrationResource(
  registrationGuid: string,
  resourceType: string
): Promise<void> {
  const session = await registrationsSession();
  await deleteRegistrationResource(registrationGuid);

  const data = await session.post('/v2/resources/', {
    data: {
      relationships: {
        registration: { data: { type: 'registrations', id: registrationGuid } },
      },
      type: 'resources',
    },
  });
  const resourceId = data.data.id;
  const apiResourceType = resourceType === 'Analytic Code' ? 'analytic_code' : resourceType;

  await session.patch(`v2/resources/${resourceId}/`, {
    data: {
      id: resourceId,
      attributes: {
        pid: 'https://doi.org/10.17605',
        resource_type: apiResourceType,
        finalized: true,
      },
      type: 'resources',
    },
  });
}

/** Port of `delete_registration_contributor`. */
export async function deleteRegistrationContributor(
  registrationGuid: string,
  userName: string
): Promise<void> {
  const session = await registrationsSession();
  const data = await session.get(`/v2/registrations/${registrationGuid}/contributors/`);
  const match = (data.data as any[]).find((contributor: any) =>
    contributor.embeds.users.data.attributes.full_name.includes(userName)
  );
  if (match) {
    await session.delete(`/v2/registrations/${registrationGuid}/contributors/${match.embeds.users.data.id}/`);
  }
}

/** Port of `get_registration_details`. */
export async function getRegistrationDetails(
  session: OsfSession,
  registrationGuid: string
): Promise<any> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/`);
  return data?.data ?? null;
}

/** Port of `get_registration_license_name`. */
export async function getRegistrationLicenseName(
  session: OsfSession,
  registrationGuid: string
): Promise<string> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/`);
  const licenseId = data.data.relationships.license.data.id;
  const licenseData = await session.get(`v2/licenses/${licenseId}/`);
  return licenseData.data.attributes.name;
}

/** Port of `get_registration_institutions`. */
export async function getRegistrationInstitutions(
  session: OsfSession,
  registrationGuid: string
): Promise<string[]> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/institutions/`);
  return (data.data as any[]).map((institution: any) => institution.id);
}

/** Port of `get_registration_provider`. */
export async function getRegistrationProvider(
  session: OsfSession,
  registrationGuid: string
): Promise<string> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/`);
  const providerId = data.data.relationships.provider.data.id;
  const providerData = await session.get(`/v2/providers/registrations/${providerId}/`);
  return providerData.data.attributes.name;
}

/** Port of `get_registration_subjects`. */
export async function getRegistrationSubjects(
  session: OsfSession,
  registrationGuid: string
): Promise<string[]> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/subjects/`);
  return (data.data as any[]).map((subject: any) => subject.attributes.text);
}

/** Port of `get_registration_contributors`. */
export async function getRegistrationContributors(
  session: OsfSession,
  registrationGuid: string
): Promise<string[]> {
  const data = await session.get(`/v2/registrations/${registrationGuid}/contributors/`);
  return (data.data as any[]).map(
    (contributor: any) => contributor.embeds.users.data.attributes.full_name
  );
}

/** Port of `get_registration_vol_key`. */
export async function getRegistrationVolKey(registrationGuid: string): Promise<string | null> {
  const session = await registrationsSession();
  const data = await session.get(`/v2/registrations/${registrationGuid}/view_only_links/`);
  return data.data?.[0]?.id ?? null;
}

/**
 * Below: functions ported for `tests/test_registration_metadata.py`. Same as the
 * sidebar block above, the Python originals open their own REGISTRATIONS_USER session.
 */

/**
 * Port of `update_registration_metadata_with_custom_data` - resets the fixture
 * registration's resource type/language (and custom-record license) to known values
 * before each metadata test.
 */
export async function updateRegistrationMetadataWithCustomData(
  registrationId: string
): Promise<void> {
  const session = await registrationsSession();
  const { licenseId } = await getLicenseDataForProvider(session, {
    licenseName: 'CC0 1.0 Universal',
  });
  await session.patch(`v2/custom_item_metadata_records/${registrationId}/`, {
    data: {
      id: registrationId,
      type: 'custom-item-metadata-records',
      attributes: {
        language: 'eng',
        resource_type_general: 'Collection',
      },
      relationships: {
        license: { data: { id: licenseId, type: 'licenses' } },
      },
    },
  });
}

/** Port of `get_funder_data_registration` - first funder's name, or null if none. */
export async function getFunderDataRegistration(
  registrationGuid: string
): Promise<string | null> {
  const session = await registrationsSession();
  const data = await session.get(`v2/custom_item_metadata_records/${registrationGuid}/`);
  const funders = data.data.attributes.funders;
  return funders && funders.length ? funders[0].funder_name : null;
}

/** Port of `update_registration_title`. */
export async function updateRegistrationTitle(
  registrationGuid: string,
  title: string
): Promise<void> {
  const session = await registrationsSession();
  await session.patch(`/v2/registrations/${registrationGuid}/`, {
    data: {
      id: registrationGuid,
      type: 'registrations',
      attributes: { title },
    },
  });
}

export async function getNodeIdByTitle(
  session: OsfSession,
  title: string
): Promise<string | null> {

  let url: string | null =
    `/v2/users/me/nodes/?filter[title]=${encodeURIComponent(title)}&page[size]=100`;

  while (url) {
    const data: any = await session.get(url);
    const match = (data?.data ?? []).find(
      (node: any) => node.attributes.title.trim() === title,
    );
    if (match) {
      return match.id;
    }
    url = data?.links?.next ?? null;
  }
  return null;
  // try {
  //   const url = `/v2/nodes/?filter[title]=${encodeURIComponent(title)}`;

  //   const response = await session.get(url);

  //   const data = response.data;

  //   if (data && data.length > 0) {
  //     return data[0].id;
  //   }

  //   return undefined;
  // } catch (error) {
  //   console.error(`Failed to get node by title "${title}":`, error);
  //   throw error;
  // }
}

/**
 * Replaces a registration's subjects with the given top-level subject names (looked
 * up in the OSF registries provider's taxonomy, which is what the metadata page's
 * subject tree shows). No Python original - added so `add top level subject` can
 * reset the fixture registration to a known baseline; see that test's comment.
 */
export async function updateRegistrationSubjects(
  registrationGuid: string,
  subjectNames: string[]
): Promise<void> {
  const session = await registrationsSession();
  const ids: string[] = [];
  for (const name of subjectNames) {
    const data = await session.get('/v2/providers/registrations/osf/subjects/', {
      'filter[text]': name,
      'page[size]': 100,
    });
    const match = (data.data as any[]).find((subject: any) => subject.attributes.text === name);
    if (!match) throw new Error(`Subject not found in the osf registries taxonomy: ${name}`);
    ids.push(match.id);
  }
  await session.put(`/v2/registrations/${registrationGuid}/relationships/subjects/`, {
    data: ids.map((id) => ({ type: 'subjects', id })),
  });
}

/**
 * Below: functions ported for `tests/test_institutions.py`.
 */

/** Port of `get_institution_metrics_summary`. Only readable by an admin of that institution. */
export async function getInstitutionMetricsSummary(
  session: OsfSession,
  institutionId = 'cos'
): Promise<any> {
  const data = await session.get(`/v2/institutions/${institutionId}/metrics/summary/`);
  return data.data;
}

/** Port of `get_institution_users_per_department`. Only readable by an admin of that institution. */
export async function getInstitutionUsersPerDepartment(
  session: OsfSession,
  institutionId = 'cos',
  department = 'QA'
): Promise<any[]> {
  const data = await session.get(`/v2/institutions/${institutionId}/metrics/users/`, {
    'filter[department]': department,
  });
  return data.data;
}

/** Port of `get_all_institutions_data`. */
export async function getAllInstitutionsData(session: OsfSession): Promise<any[]> {
  const data = await session.get('/v2/institutions/');
  return data.data;
}

/**
 * Synchronous version of `getAllInstitutionsData` that returns only the ids, for
 * building one test per institution while Playwright collects tests (collection is
 * synchronous, so the async session can't be used there - the Python suite likewise
 * called the API at pytest collection time). `/v2/institutions/` is public, so no
 * auth is needed. See `getPublicListSync` for how the result is cached.
 */
export function getAllInstitutionIdsSync(): string[] {
  return getPublicListSync('OSF_INSTITUTION_IDS', '/v2/institutions/', 'institution list', (data) =>
    data.map((institution) => institution.id)
  );
}

/**
 * Fetches a public API list while Playwright collects tests, and maps it down to what
 * the spec needs. The main runner process collects first and then spawns the workers
 * with its env, so the mapped result is cached in an env var (`cacheKey`) and fetched
 * only once per run instead of once per worker - keep the mapped value small, Windows
 * caps an env var at 32767 characters.
 *
 * A failed fetch is cached too, and rethrown from the cache: every process must
 * collect the same test list, and a worker whose own retry succeeded would register
 * tests the runner never scheduled. The caller catches the error so a bad fetch
 * fails only its own spec instead of aborting the whole run at load time.
 */
function getPublicListSync<T>(
  cacheKey: string,
  path: string,
  description: string,
  map: (data: any[]) => T
): T {
  if (!process.env[cacheKey]) {
    const fetched = fetchPublicListSync(path);
    process.env[cacheKey] = JSON.stringify(
      fetched.error !== undefined ? { error: fetched.error } : { value: map(fetched.data as any[]) }
    );
  }
  const result: { value?: T; error?: string } = JSON.parse(process.env[cacheKey] as string);
  if (result.error !== undefined) {
    throw new Error(`Could not fetch the ${description}: ${result.error}`);
  }
  return result.value as T;
}

function fetchPublicListSync(path: string): { data?: any[]; error?: string } {
  const url = `${settings.API_DOMAIN}${path}`;
  // Retries a throttled (429) response after its Retry-After, up to 3 attempts - the
  // API is often still throttled from the previous spec when this one is collected.
  const script =
    'const get = async (attempt) => {' +
    '  const r = await fetch(process.argv[1], {' +
    '    headers: { Accept: "application/vnd.api+json", ...JSON.parse(process.argv[2]) },' +
    '  });' +
    '  if (r.status === 429 && attempt < 3) {' +
    '    const wait = Math.min(Number(r.headers.get("retry-after")) || 5, 90) + 1;' +
    '    await new Promise((resolve) => setTimeout(resolve, wait * 1000));' +
    '    return get(attempt + 1);' +
    '  }' +
    '  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);' +
    '  return r.json();' +
    '};' +
    'get(1)' +
    '.then((d) => process.stdout.write(JSON.stringify(d.data)))' +
    '.catch((e) => { process.stderr.write(String(e)); process.exit(1); });';
  try {
    const output = execFileSync(process.execPath, ['-e', script, url, JSON.stringify(settings.RL_BYPASS_HEADERS)], {
      encoding: 'utf-8',
      timeout: 300000,
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 64 * 1024 * 1024,
    });
    return { data: JSON.parse(output) };
  } catch (error) {
    const stderr = (error as { stderr?: string }).stderr;
    return { error: stderr?.trim() || String(error) };
  }
}

/**
 * Waits until test.osf.io stops throttling the API (`429 "Request was throttled.
 * Expected available in N seconds."`, see `CLAUDE.md`). While throttled the app
 * covers every page with a maintenance overlay, so tests fail on unrelated clicks
 * and navigations. Uses the public `/v2/status/` endpoint and sleeps for the time
 * the API asks for. Throws if the throttle outlasts `maxWaitMs`.
 */
export async function waitForApiThrottleToClear(maxWaitMs = 180000): Promise<void> {
  const deadline = Date.now() + maxWaitMs;
  for (;;) {
    const response = await fetch(`${settings.API_DOMAIN}/v2/status/`, {
      headers: { Accept: 'application/vnd.api+json', ...settings.RL_BYPASS_HEADERS },
    });
    if (response.status !== 429) return;
    const body = await response.text();
    const seconds =
      Number(response.headers.get('retry-after')) ||
      Number(body.match(/available in (\d+) second/)?.[1]) ||
      5;
    const remaining = deadline - Date.now();
    if (remaining <= 0) {
      throw new Error(`API still throttled after ${maxWaitMs / 1000}s: ${body}`);
    }
    await new Promise((resolve) => setTimeout(resolve, Math.min((seconds + 1) * 1000, remaining)));
  }
}

/**
 * Below: functions ported for `tests/test_preprints.py`. Like the Python originals,
 * the ones whose `session` is optional fall back to a USER_ONE session
 * (`get_default_session()`) - USER_ONE moderates the Selenium preprint providers.
 */

let cachedDefaultSession: Promise<OsfSession> | undefined;

/** Port of `get_default_session()` - one shared USER_ONE session, lazily created. */
function defaultSession(): Promise<OsfSession> {
  if (!cachedDefaultSession) {
    cachedDefaultSession = createSession();
  }
  return cachedDefaultSession;
}

/** Port of `get_user_two_session`. The caller disposes it. */
export function getUserTwoSession(): Promise<OsfSession> {
  return createSession(settings.USER_TWO, settings.USER_TWO_PASSWORD);
}

/** Port of `get_subject_id_for_provider`. */
export async function getSubjectIdForProvider(
  session: OsfSession,
  {
    providerType = 'preprints',
    providerId = 'osf',
    subjectName = 'Engineering',
  }: { providerType?: string; providerId?: string; subjectName?: string } = {}
): Promise<string> {
  const data = await session.get(`v2/providers/${providerType}/${providerId}/subjects/`, {
    'page[size]': 1000,
  });
  const match = (data.data as any[]).find((subject) => subject.attributes.text === subjectName);
  if (!match) throw new Error(`Subject '${subjectName}' not found for provider '${providerId}'`);
  return match.id;
}

/** Port of `get_moderation_type_for_provider` - 'pre-moderation', 'post-moderation' or null. */
export async function getModerationTypeForProvider(
  session: OsfSession,
  {
    providerType = 'preprints',
    providerId = 'osf',
  }: { providerType?: string; providerId?: string } = {}
): Promise<string | null> {
  const data = await session.get(`v2/providers/${providerType}/${providerId}/`);
  return data.data?.attributes.reviews_workflow ?? null;
}

/**
 * Polls until a just-made API write is visible to reads. On uat1 the API has
 * occasionally answered from before a write a moment after it (an `accept` refused
 * because the preprint was still "initial" right after `submit`; a moderator page
 * that loaded without the withdrawal request just created), so the setup helpers
 * below wait for their own writes before a test goes on.
 */
async function waitUntilVisible(
  description: string,
  check: () => Promise<boolean>,
  timeoutMs = 15000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting until ${description}`);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
}

/**
 * Shared tail of `create_preprint` and `create_new_preprint_version`: uploads a file
 * to the preprint in WaterButler, makes it the primary file, publishes the preprint
 * unless its provider is moderated, and (when moderated) submits it for review.
 */
async function attachFileAndSubmitPreprint(
  session: OsfSession,
  preprintId: string,
  providerId: string,
  fileName: string
): Promise<string> {
  // WaterButler can answer 404 "Guid not resolved" for a preprint created a moment ago,
  // and on uat1 has dropped the upload's connection ("socket hang up"). A dropped upload
  // may still have landed, so a retry answering 409 means the file is already there.
  const uploadUrl = `${settings.FILE_DOMAIN}/v1/resources/${preprintId}/providers/osfstorage/`;
  let fileId = '';
  let connectionDrops = 0;
  await waitUntilVisible(`WaterButler resolves preprint ${preprintId}`, async () => {
    try {
      const { metadata } = await uploadFakeFile(session, undefined, fileName, uploadUrl);
      // WaterButler's id is prefixed with the provider (`osfstorage/627a5b...`).
      fileId = metadata.data.id.split('/')[1];
      return true;
    } catch (error) {
      if (error instanceof OsfApiError && error.status === 404) return false;
      if (error instanceof OsfApiError && error.status === 409 && connectionDrops) {
        const listing = await session.get(uploadUrl);
        const file = listing.data.find((item: any) => item.attributes.name === fileName);
        fileId = file.id.split('/')[1];
        return true;
      }
      const connectionDropped =
        !(error instanceof OsfApiError) && /socket hang up|ECONNRESET/.test(String(error));
      if (connectionDropped && connectionDrops < 2) {
        connectionDrops++;
        return false;
      }
      throw error;
    }
  }, 60000);
  // A pre-moderated preprint can't be published until a moderator accepts it, and a
  // post-moderated one is published by the `submit` review action below.
  const moderationType = await getModerationTypeForProvider(session, { providerId });
  const data = await session.patch(`/v2/preprints/${preprintId}/`, {
    data: {
      id: preprintId,
      type: 'preprints',
      attributes: { is_published: moderationType === null },
      relationships: { primary_file: { data: { type: 'files', id: fileId } } },
    },
  });
  if (moderationType !== null) {
    // `submit` is refused ("A primary file is required to submit a preprint for
    // moderation") when it reads the preprint from before the PATCH above.
    await waitUntilVisible(`preprint ${preprintId} has its primary file`, async () => {
      const primaryFile = (await getPreprintDetails(session, preprintId)).relationships
        ?.primary_file;
      const reference = primaryFile?.data?.id ?? primaryFile?.links?.related?.href ?? '';
      return String(reference).includes(fileId);
    });
    await session.post(`/v2/preprints/${preprintId}/review_actions/`, {
      data: {
        type: 'review_actions',
        attributes: { trigger: 'submit' },
        relationships: { target: { data: { id: preprintId, type: 'preprints' } } },
      },
    });
    await waitUntilVisible(`preprint ${preprintId} is submitted`, async () => {
      const preprint = await getPreprintDetails(session, preprintId);
      return preprint.attributes.reviews_state !== 'initial';
    });
  }
  return data.data.id;
}

export interface CreatePreprintOptions {
  providerId?: string;
  title?: string;
  licenseName?: string;
  subjectName?: string;
}

/**
 * Port of `create_preprint` - creates a preprint with a file and submits it (published
 * straight away for an unmoderated provider). Returns the preprint guid.
 */
export async function createPreprint(
  session: OsfSession,
  {
    providerId = 'osf',
    title = 'OSF Selenium Preprint',
    licenseName = 'CC0 1.0 Universal',
    subjectName = 'Engineering',
  }: CreatePreprintOptions = {}
): Promise<string> {
  const { licenseId, requiredFields } = await getLicenseDataForProvider(session, { licenseName });
  const copyrightHolders = requiredFields.includes('copyrightHolders')
    ? ['OSF Selenium Tester', 'QA Guy']
    : [];
  const subjectId = await getSubjectIdForProvider(session, { providerId, subjectName });
  const data = await session.post('/v2/preprints/', {
    data: {
      type: 'preprints',
      attributes: {
        title,
        description: 'Preprint created via the OSF api',
        subjects: [[subjectId]],
        // The year is set even when the license doesn't need it: without it the Edit
        // Preprint page thinks the preprint has unsaved changes (ENG-3782).
        license_record: { copyright_holders: copyrightHolders, year: new Date().getFullYear() },
        tags: ['qatest', 'selenium', 'AQA preprint tag'],
        has_coi: false,
        has_data_links: 'available',
        data_links: ['https://osf.io/'],
        has_prereg_links: 'no',
        why_no_prereg: 'QA Selenium Testing',
      },
      relationships: {
        license: { data: { type: 'licenses', id: licenseId } },
        provider: { data: { type: 'providers', id: providerId } },
      },
    },
  });
  return attachFileAndSubmitPreprint(session, data.data.id, providerId, 'OSF Test File.txt');
}

/** Port of `create_new_preprint_version`. Returns the new version's guid (`<guid>_v2`). */
export async function createNewPreprintVersion(
  session: OsfSession,
  preprintId: string,
  providerId = 'selpremod'
): Promise<string> {
  const data = await session.post(`/v2/preprints/${preprintId}/versions/`, {
    data: { type: 'preprint-versions' },
    meta: { version: '2.0' },
  });
  return attachFileAndSubmitPreprint(session, data.data.id, providerId, 'OSF Test File V2.txt');
}

async function postReviewAction(
  session: OsfSession | undefined,
  preprintId: string,
  trigger: 'accept' | 'reject',
  comment: string
): Promise<void> {
  const resolved = session ?? (await defaultSession());
  await resolved.post(`/v2/preprints/${preprintId}/review_actions/`, {
    data: {
      type: 'review_actions',
      attributes: { trigger, comment },
      relationships: { target: { data: { id: preprintId, type: 'preprints' } } },
    },
  });
}

/** Port of `accept_moderated_preprint`. Defaults to USER_ONE, the providers' moderator. */
export function acceptModeratedPreprint(preprintId: string, session?: OsfSession): Promise<void> {
  return postReviewAction(session, preprintId, 'accept', 'Preprint Accepted via OSF api');
}

/** Port of `reject_moderated_preprint`. Defaults to USER_ONE, the providers' moderator. */
export function rejectModeratedPreprint(preprintId: string, session?: OsfSession): Promise<void> {
  return postReviewAction(session, preprintId, 'reject', 'Preprint Rejected via OSF api');
}

/** Port of `get_preprint_publish_and_review_states` - `[is_published, reviews_state]`. */
export async function getPreprintPublishAndReviewStates(
  preprintId: string,
  session?: OsfSession
): Promise<[boolean, string]> {
  const preprint = await getPreprintDetails(session ?? (await defaultSession()), preprintId);
  return [preprint.attributes.is_published, preprint.attributes.reviews_state];
}

/** Port of `get_preprint_requests_records`. */
export async function getPreprintRequestsRecords(
  preprintId: string,
  session?: OsfSession
): Promise<any[]> {
  const resolved = session ?? (await defaultSession());
  const data = await resolved.get(`v2/preprints/${preprintId}/requests/`);
  return data.data ?? [];
}

/**
 * Port of `get_preprint_id` - despite the Python name, it returns the id of the
 * preprint's last request record (its withdrawal request), not the preprint's own id.
 */
export async function getPreprintRequestId(
  preprintId: string,
  session?: OsfSession
): Promise<string> {
  const requests = await getPreprintRequestsRecords(preprintId, session);
  return requests.length ? requests[requests.length - 1].id : '';
}

/** Port of `accept_withdraw_preprint` - accepts a withdrawal request by its request id. */
export async function acceptWithdrawPreprint(
  requestId: string,
  session?: OsfSession
): Promise<void> {
  const resolved = session ?? (await defaultSession());
  await resolved.post('/v2/actions/requests/preprints/', {
    data: {
      type: 'preprint-request-actions',
      attributes: { trigger: 'accept', comment: 'Preprint Withdraw Approval via OSF api' },
      relationships: { target: { data: { id: requestId, type: 'preprint-requests' } } },
    },
  });
}

/** Port of `create_preprint_withdrawal_request`. */
export async function createPreprintWithdrawalRequest(
  session: OsfSession,
  preprintId: string
): Promise<void> {
  await session.post(`/v2/preprints/${preprintId}/requests/`, {
    data: {
      type: 'preprint-requests',
      attributes: { request_type: 'withdrawal', comment: 'Withdrawal Request via OSF api' },
      relationships: { target: { data: { id: preprintId, type: 'preprints' } } },
    },
  });
  await waitUntilVisible(`the withdrawal request for ${preprintId} is listed`, async () => {
    const requests = await getPreprintRequestsRecords(preprintId, session);
    return requests.some((request) => request.attributes.request_type === 'withdrawal');
  });
}

/** Port of `get_most_recent_preprint_node_id`. */
export async function getMostRecentPreprintNodeId(session?: OsfSession): Promise<string | null> {
  const resolved = session ?? (await defaultSession());
  const data = await resolved.get('/v2/preprints/');
  const match = (data.data as any[]).find((preprint) => preprint.attributes.is_published);
  return match?.id ?? null;
}

async function getPreprintMetric(
  preprintId: string,
  metric: 'views' | 'downloads',
  session?: OsfSession
): Promise<number> {
  const resolved = session ?? (await defaultSession());
  const data = await resolved.get(`/v2/preprints/${preprintId}/`, { [`metrics[${metric}]`]: 'total' });
  return data.meta.metrics[metric];
}

/** Port of `get_preprint_views_count`. */
export function getPreprintViewsCount(preprintId: string, session?: OsfSession): Promise<number> {
  return getPreprintMetric(preprintId, 'views', session);
}

/**
 * Port of `get_preprint_downloads_count`. Python read the primary file's
 * `extra.downloads` from `/files/osfstorage/`, but that counter doesn't change when
 * the preprint is downloaded from its page (seen on uat1: it stayed 0 while the page
 * went from 1 to 2). The page shows `metrics[downloads]`, so that's read here.
 */
export function getPreprintDownloadsCount(preprintId: string, session?: OsfSession): Promise<number> {
  return getPreprintMetric(preprintId, 'downloads', session);
}

/** Port of `get_providers_total` - how many preprints a preprint provider has. */
export async function getProvidersTotal(session: OsfSession, providerId: string): Promise<number> {
  const id = providerId.toLowerCase().replace(/ /g, '');
  const data = await session.get(`/v2/providers/preprints/${id}/preprints/`);
  return data.links.meta.total;
}

/** Port of `add_contributor_to_preprint` - adds a bibliographic write contributor. */
export async function addContributorToPreprint(
  session: OsfSession,
  preprintId: string,
  userName: string
): Promise<void> {
  const userId = await getUserGuid(session, userName);
  await session.post(`/v2/preprints/${preprintId}/contributors/`, {
    data: {
      type: 'contributors',
      attributes: { full_name: userName, permission: 'write', bibliographic: true },
      relationships: { users: { data: { type: 'users', id: userId } } },
    },
  });
}

/** Port of `get_preprint_file_name`. */
export async function getPreprintFileName(session: OsfSession, preprintId: string): Promise<string> {
  const data = await session.get(`/v2/preprints/${preprintId}/files/osfstorage`);
  return data.data[0].attributes.name;
}

/** Port of `get_preprints_list_for_user` - the current user's preprints (first page). */
export async function getPreprintsListForUser(session: OsfSession): Promise<any[]> {
  const data = await session.get('/v2/users/me/preprints/');
  return data.data;
}

/** Port of `get_preprint_supplemental_material_guid` - the linked project's guid, if any. */
export async function getPreprintSupplementalMaterialGuid(
  session: OsfSession,
  preprintId: string
): Promise<string | null> {
  const data = await session.get(`/v2/preprints/${preprintId}/relationships/node/`);
  return data.data?.id ?? null;
}

/**
 * The preprint record. Stands in for the Python `get_preprint_file_version`,
 * `get_preprint_created_date`, `get_preprint_modified_date`,
 * `get_preprint_publication_date` and `get_preprint_provider`, which each fetched it
 * again to read one attribute.
 */
export async function getPreprintDetails(session: OsfSession, preprintId: string): Promise<any> {
  const data = await session.get(`/v2/preprints/${preprintId}/`);
  return data.data;
}

/** Port of `get_preprint_license_name`. */
export async function getPreprintLicenseName(
  session: OsfSession,
  preprintId: string
): Promise<string> {
  const preprint = await getPreprintDetails(session, preprintId);
  const licenseData = await session.get(`v2/licenses/${preprint.relationships.license.data.id}/`);
  return licenseData.data.attributes.name;
}

/** Port of `get_preprint_subjects`. */
export async function getPreprintSubjects(
  session: OsfSession,
  preprintId: string
): Promise<string[]> {
  const data = await session.get(`/v2/preprints/${preprintId}/subjects/`);
  return (data.data as any[]).map((subject) => subject.attributes.text);
}

/** The fields of a preprint provider that the preprints spec's per-provider tests use. */
export interface PreprintProvider {
  id: string;
  name: string;
  domain: string;
  domainRedirectEnabled: boolean;
  allowSubmissions: boolean;
  additionalProviders: string[];
}

export interface ViewOnlyLinkOptions {
  name?: string;
  anonymous?: boolean;
}

export async function createProjectViewOnlyLink(
  session: OsfSession,
  nodeId: string,
  { name = 'API created VOL', anonymous = false }: ViewOnlyLinkOptions = {}
): Promise<string | null> {

  const payload = {
    data: {
      type: 'view-only-links',
      attributes: { name, anonymous },
    },
  };

  const data = await session.post(`/v2/nodes/${nodeId}/view_only_links/`, payload);

  if (!data) {
    return null;
  }
  // return just the key value (i.e. access token)
  return data?.data?.attributes?.key ?? null;
}

export async function getViewOnlyLinkId(
  session: OsfSession,
  nodeId: string,
  volKey: string
): Promise<string | null> {
  const data = await session.get(`/v2/nodes/${nodeId}/view_only_links/?page[size]=100`);
  const link = data?.data?.find(
    (vol: { attributes?: { key?: string } }) => vol.attributes?.key === volKey
  );
  return link?.id ?? null;
}

export async function deleteProjectViewOnlyLink(
  session: OsfSession,
  nodeId: string,
  volKey: string,
): Promise<void> {
  const volId = await getViewOnlyLinkId(session, nodeId, volKey)
  await session.delete(`/v2/nodes/${nodeId}/view_only_links/${volId}/`);
 
}

export interface NodeAnalyticsAttributes {
    popular_pages: { path: string; route: string; title: string; count: number }[];
    unique_visits: { date: string; count: number }[];
    time_of_day: { hour: number; count: number }[];
    referer_domain: { referer_domain: string; count: number }[];
  }

  export interface NodeAnalyticsData {
    id: string;
    type: 'node-analytics';
    attributes: NodeAnalyticsAttributes;
  }

  /**
   * Return the data from the metrics Node Analytics query for a given project node.
   * There are three timespans available: 'week', 'fortnight', and 'month'.
   *
   * `session` is an APIRequestContext whose baseURL is the API domain root
   * (e.g. https://api.staging.osf.io/), with auth headers if your API needs them.
   */
  export async function getProjectNodeAnalyticsData(
    session: OsfSession,
    nodeId: string,
    timespan: AnalyticsTimespan = 'week',
  ): Promise<NodeAnalyticsData | null> {
    const url = `_/metrics/query/node_analytics/${nodeId}/${timespan}/`;
    const body = await session.get(url);
    return body?.data || null;
  }

  /** Index of today's (UTC) entry in unique_visits; falls back to the last entry. */
  export function todayIndex(attrs: NodeAnalyticsAttributes, now = new Date()): number {
    const today = now.toISOString().slice(0, 10);
    const i = attrs.unique_visits.findIndex((d) => d.date.startsWith(today));
    return i >= 0 ? i : attrs.unique_visits.length - 1;
  }

  /** Index of the current (UTC) hour in time_of_day, or -1 if absent. */
  export function currentHourIndex(attrs: NodeAnalyticsAttributes, now = new Date()): number {
    return attrs.time_of_day.findIndex((d) => d.hour === now.getUTCHours());
  }

  export interface ProjectRelatedCounts {
    forksCount: number;
    linksToCount: number;
    templateCount: number;
}

/** Duplicates (forks), links to this project, and template copies for a node. */
export async function getProjectRelatedCounts(
    session: OsfSession,
    nodeId: string,
): Promise<ProjectRelatedCounts> {
    const body = await session.get(`v2/nodes/${nodeId}/?related_counts=true`);
    const rels = body.data.relationships;
    return {
        forksCount: rels.forks?.links?.related?.meta?.count ?? 0,
        linksToCount: rels.linked_by_nodes?.links?.related?.meta?.count ?? 0,
        templateCount: body.meta?.templated_by_count ?? 0,
    };
}

export interface NodeDetails {
  id: string;
  type: string;
  attributes: {
    title: string;
    description: string;
    tags: string[];
    date_created: string;
    date_modified: string;
    [key: string]: unknown;
  };
  relationships?: Record<string, unknown>;
}

export async function getNodeDetails(
  session:OsfSession,
  nodeId: string,
): Promise<NodeDetails | null> {
  const data = await session.get(`/v2/nodes/${nodeId}/`);
  return (data?.data as NodeDetails) ?? null;
}

export async function getProjectLicenseName(
  session: OsfSession,
  nodeId: string,
): Promise<string> {
  const data = await session.get(`/v2/nodes/${nodeId}/`);
  const licenseId: string = data.data.relationships.license.data.id;
  const licenseData = await session.get(`/v2/licenses/${licenseId}/`);
  return licenseData.data.attributes.name;
}

/**
 * Retrieves affiliated institution list for a given project.
 */
export async function getProjectInstitutions(
  session: OsfSession,
  nodeId: string,
): Promise<string[]> {
  const data = await session.get(`/v2/nodes/${nodeId}/institutions/`);
  return data.data.map((institution: any) => institution.id);
}

/**
 * Retrieves subjects for a given project.
 */
export async function getProjectSubjects(
  session: OsfSession,
  nodeId: string,
): Promise<string[]> {
  const data = await session.get(`/v2/nodes/${nodeId}/subjects/`);
  return data.data.map((subject: any) => subject.attributes.text);
}

/**
 * Retrieves contributors for a given project.
 */
export async function getProjectContributors(
  session: OsfSession,
  nodeId: string,
): Promise<string[]> {
  const data = await session.get(`/v2/nodes/${nodeId}/contributors/`);
  return data.data.map(
    (contributor: any) => contributor.embeds.users.data.attributes.full_name,
  );
}
/**
 * Synchronous port of `get_providers_list()` for preprint providers, to build one
 * test per provider while Playwright collects tests, like pytest's
 * `@pytest.fixture(params=get_providers())`. `/v2/providers/preprints/` is public.
 */
export function getPreprintProvidersSync(): PreprintProvider[] {
  return getPublicListSync(
    'OSF_PREPRINT_PROVIDERS',
    '/v2/providers/preprints/',
    'preprint provider list',
    (data) =>
      data.map((provider) => ({
        id: provider.id,
        name: provider.attributes.name,
        domain: provider.attributes.domain,
        domainRedirectEnabled: provider.attributes.domain_redirect_enabled,
        allowSubmissions: provider.attributes.allow_submissions,
        additionalProviders: provider.attributes.additional_providers ?? [],
      }))
  );

}

/** The fields of a registration provider that the registries spec's per-provider test uses. */
export interface RegistrationProvider {
  id: string;
  brandedDiscoveryPage: boolean;
}

/**
 * Synchronous port of `get_providers_list(type='registrations')`, to build one test per
 * registration provider while Playwright collects tests, like pytest's
 * `@pytest.fixture(params=providers())`. `/v2/providers/registrations/` is public and
 * isn't paginated (the Python call read only `data` too).
 */
export function getRegistrationProvidersSync(): RegistrationProvider[] {
  return getPublicListSync(
    'OSF_REGISTRATION_PROVIDERS',
    '/v2/providers/registrations/',
    'registration provider list',
    (data) =>
      data.map((provider) => ({
        id: provider.id,
        brandedDiscoveryPage: Boolean(provider.attributes.branded_discovery_page),
      }))
  );
}

/** The fields of a collection provider that the collections spec's per-provider test uses. */
export interface CollectionProvider {
  id: string;
  name: string;
}

/**
 * Synchronous port of `TestCollectionDiscoverPages.providers()`, to build one test per
 * collection provider while Playwright collects tests. Like Python, it keeps only the
 * providers with `allow_submissions` set - turning that off in the admin app is how old
 * testing collections are left out. `/v2/providers/collections/` is public and isn't
 * paginated (the Python call read only `data` too).
 */
export function getCollectionProvidersSync(): CollectionProvider[] {
  return getPublicListSync(
    'OSF_COLLECTION_PROVIDERS',
    '/v2/providers/collections/',
    'collection provider list',
    (data) =>
      data
        .filter((provider) => provider.attributes.allow_submissions)
        .map((provider) => ({ id: provider.id, name: provider.attributes.name }))
  );
}

/**
 * Port of `get_registration_schemas_for_provider` - `[name, id]` pairs of the schemas a
 * registration provider allows.
 */
export async function getRegistrationSchemasForProvider(
  session: OsfSession,
  providerId = 'osf'
): Promise<Array<[string, string]>> {
  const data = await session.get(`/v2/providers/registrations/${providerId}/schemas/`, {
    'page[size]': 50,
  });
  return (data.data as any[]).map((schema) => [schema.attributes.name, schema.id]);
}

/**
 * Port of `create_draft_registration_without_project`. Returns the draft's id. Python
 * sent `provider: null`; the provider the schema list came from (`osf`) is sent here.
 */
export async function createDraftRegistrationWithoutProject(
  session: OsfSession,
  schemaId: string,
  providerId = 'osf'
): Promise<string> {
  const data = await session.post('/v2/draft_registrations/', {
    data: {
      type: 'draft_registrations',
      // Required since the API added the acceptable-use confirmation (400 without it).
      attributes: { acceptable_use_confirmed: true },
      relationships: {
        registration_schema: { data: { type: 'registration-schemas', id: schemaId } },
        provider: { data: { type: 'registration-providers', id: providerId } },
      },
    },
  });
  return data.data.id;
}

/** Deletes a draft registration (not part of the Python API - its drafts were never cleaned up). */
export async function deleteDraftRegistration(session: OsfSession, draftId: string): Promise<void> {
  await session.delete(`/v2/draft_registrations/${draftId}/`);
}

/** Port of `update_draft_registration_subjects`. */
export async function updateDraftRegistrationSubjects(
  session: OsfSession,
  draftId: string,
  subjectIds: string[]
): Promise<void> {
  await session.put(`/v2/draft_registrations/${draftId}/relationships/subjects/`, {
    data: subjectIds.map((id) => ({ type: 'subjects', id })),
  });
}

/**
 * Port of `create_draft_registration_with_summary_and_subject` - a draft registration of
 * `nodeId` with the Open-Ended `summary` response and `subjectIds` set. Returns the
 * draft's id (Python returned the whole response).
 */
export async function createDraftRegistrationWithSummaryAndSubject(
  session: OsfSession,
  {
    nodeId,
    schemaId,
    summary,
    subjectIds = [],
  }: { nodeId: string; schemaId: string; summary?: string; subjectIds?: string[] }
): Promise<string> {
  const data = await session.post(`/v2/nodes/${nodeId}/draft_registrations/`, {
    data: {
      type: 'draft_registrations',
      attributes: {
        acceptable_use_confirmed: true,
        ...(summary ? { registration_responses: { summary, uploader: [] } } : {}),
      },
      relationships: {
        registration_schema: { data: { id: schemaId, type: 'registration-schemas' } },
      },
    },
  });
  const draftId: string = data.data.id;
  if (subjectIds.length) {
    await updateDraftRegistrationSubjects(session, draftId, subjectIds);
  }
  return draftId;
}

/** Port of `delete_registration_version_draft` - deletes an in-progress registration update. */
export async function deleteRegistrationVersionDraft(
  session: OsfSession,
  schemaResponseId: string
): Promise<void> {
  await session.delete(`/v2/schema_responses/${schemaResponseId}/`);
}

/**
 * Deletes the registration's unsubmitted update, if any. A registration can only have
 * one update in progress, and while it does the overview page has no "Update" button -
 * so one left behind by an interrupted run blocks every later run.
 */
export async function deleteInProgressRegistrationUpdates(
  session: OsfSession,
  registrationId: string
): Promise<void> {
  const data = await session.get(`/v2/registrations/${registrationId}/schema_responses/`);
  for (const update of data.data as any[]) {
    if (update.attributes.reviews_state === 'in_progress') {
      await deleteRegistrationVersionDraft(session, update.id);
    }
  }
}

/** Port of `delete_project` - deletes `guid` only if it is one of the session user's nodes. */
export async function deleteProject(session: OsfSession, guid: string): Promise<void> {
  const owner = await currentUser(session);
  const data = await session.get(owner.nodesUrl);
  if ((data.data as any[]).some((node) => node.id === guid)) {
    await session.delete(`/v2/nodes/${guid}/`);
  }
}
