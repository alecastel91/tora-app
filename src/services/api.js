/**
 * API Service
 * Handles all communication with the backend
 */
import { onRefusedToken } from '../utils/refusedToken';
import { normalizeBillingStatus } from '../utils/subscription';

// Use relative URL to work with proxy
const API_URL = import.meta.env.VITE_API_URL || '/api';

// Query string without the empty filters: URLSearchParams writes a missing
// value as the text "undefined" (e.g. activeProfileId before the profile has
// loaded), which the server can't read.
const toQuery = (filters) => new URLSearchParams(
  Object.entries(filters).filter(([, v]) => v !== undefined && v !== null)
).toString();

// One app load used to send ~70 requests, many of them the same GET fired by
// several screens at once (the tabs pre-warm together). Identical GETs that
// start within a moment of each other share one request; each caller reads its
// own clone. Nothing is cached, and a GET never joins one that may predate a
// change: writes empty the map when they start and again when they finish, and
// a request older than SHARE_MS is not joined (a refetch after a realtime
// event or a push goes to the server).
const SHARE_MS = 300;
const inFlight = new Map();
/** Something changed on the server (a realtime event, a push): the next GETs go out fresh. */
export const invalidateSharedGets = () => inFlight.clear();
// The Authorization each answer was asked with, for a refusal (see handleResponse).
const sentWith = new WeakMap();
const askedWith = (options, response) => { sentWith.set(response, options.headers?.Authorization); return response; };
const fetch = (url, options = {}) => {
  const method = (options.method || 'GET').toUpperCase();
  const { method: _m, headers = {}, ...rest } = options;
  if (method !== 'GET') {
    inFlight.clear();
    const write = window.fetch(url, options).then((response) => askedWith(options, response));
    const clear = () => inFlight.clear();
    write.then(clear, clear);
    return write;
  }
  // Only plain GETs are shared: an abortable call or one with any other option goes out on its own.
  if (Object.keys(rest).length || headers instanceof Headers) return window.fetch(url, options).then((response) => askedWith(options, response));
  const key = `${String(url)} ${JSON.stringify(headers)}`;
  const shared = inFlight.get(key);
  if (shared && Date.now() - shared.at < SHARE_MS) return shared.request.then((response) => askedWith(options, response.clone()));
  const request = window.fetch(url, options);
  inFlight.set(key, { request, at: Date.now() });
  const done = () => { if (inFlight.get(key)?.request === request) inFlight.delete(key); };
  request.then(done, done);
  return request.then((response) => askedWith(options, response.clone()));
};

class ApiService {
  constructor() {
    this.token = localStorage.getItem('token');
  }

  // Set authorization header
  getHeaders() {
    return { 'Content-Type': 'application/json', ...this.getAuthHeaders() };
  }

  /** Authorization only — for multipart bodies, where the browser sets Content-Type (with the boundary). */
  getAuthHeaders() {
    const headers = {};

    if (this.token) {
      headers['Authorization'] = `Bearer ${this.token}`;
    }

    return headers;
  }

  // Save token
  setToken(token) {
    this.token = token;
    localStorage.setItem('token', token);
  }

  // Remove token
  removeToken() {
    this.token = null;
    localStorage.removeItem('token');
  }

  // Handle API response
  async handleResponse(response) {
    // First check if the response is ok
    if (!response.ok) {
      // Try to parse error data
      let errorData = {};
      try {
        errorData = await response.json();
      } catch {
        // If parsing fails, use status text
        errorData = { error: response.statusText || 'Something went wrong' };
      }

      // Beta feedback context: remember the last API error this session so
      // a report filed seconds later carries it silently.
      if (typeof window !== 'undefined') {
        window.__toraLastApiError = `${response.status} ${response.url?.replace(/^https?:\/\/[^/]+/, '')} — ${errorData.error || response.statusText || ''}`.slice(0, 500);
      }

      // Identity gate tripped: one global signal instead of per-call-site
      // handling. App.js listens and opens the verification prompt.
      if (errorData.code === 'VERIFICATION_REQUIRED' && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('tora:verification-required', { detail: errorData }));
      }

      // Free-tier offer allowance exhausted: one global signal, App.js shows
      // the upgrade dialog (same pattern as the verification gate).
      if (errorData.code === 'OFFER_LIMIT' && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('tora:offer-limit', { detail: errorData }));
      }

      // Token expired/invalid mid-session (F6-01). The auth middleware returns
      // 401 with a token-mentioning message; operation-level 401s (bad login,
      // wrong current password) do not mention "token" and login bypasses this
      // handler entirely, so this fires only on a genuinely dead session. One
      // global signal — App.js clears the token and shows login — instead of
      // every call site failing silently until a manual reload.
      if (response.status === 401 && /token/i.test(errorData.error || '')
          && typeof window !== 'undefined') {
        const next = onRefusedToken({ sent: sentWith.get(response)?.replace('Bearer ', ''), held: this.token, stored: localStorage.getItem('token') });
        if (next === 'reload') window.location.reload();
        else if (next === 'signOut') window.dispatchEvent(new CustomEvent('tora:session-expired', { detail: errorData }));
      }

      // Create an error object that mimics axios structure
      const error = new Error(errorData.message || errorData.error || 'Request failed');
      error.code = errorData.code; // machine-readable reason (e.g. LIVE_BOOKINGS)
      error.response = {
        status: response.status,
        data: errorData
      };
      throw error;
    }

    // Try to parse successful response
    try {
      const data = await response.json();
      return data;
    } catch (error) {
      console.error('Failed to parse response:', error);
      throw new Error('Invalid response format from server');
    }
  }

  // AUTH ENDPOINTS
  async signup(userData) {
    const response = await fetch(`${API_URL}/auth/signup`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(userData)
    });

    const data = await this.handleResponse(response);

    // Save token if signup successful
    if (data.token) {
      this.setToken(data.token);
    }

    return data;
  }

  async login(email, password) {
    try {
      const response = await fetch(`${API_URL}/auth/login`, {
        method: 'POST',
        headers: this.getHeaders(),
        body: JSON.stringify({ email, password })
      });

      const responseText = await response.text();

      // Parse the response text as JSON
      let data;
      try {
        data = JSON.parse(responseText);
      } catch (parseError) {
        console.error('Failed to parse response as JSON:', parseError);
        throw new Error('Invalid JSON response from server');
      }

      // Check if response was successful
      if (!response.ok) {
        throw new Error(data.error || 'Login failed');
      }

      // Save token if login successful
      if (data.token) {
        this.setToken(data.token);
      }

      return data;
    } catch (error) {
      console.error('API Service: Login failed', error);
      throw error;
    }
  }

  async logout() {
    // The token goes first: a slow answer must not keep it, nor take away the
    // one of whoever signs in meanwhile.
    const headers = this.getHeaders();
    this.removeToken();
    try {
      await fetch(`${API_URL}/auth/logout`, { method: 'POST', headers });
    } catch (error) {
      console.error('Logout error:', error);
    }
  }

  async getCurrentUser() {
    const response = await fetch(`${API_URL}/auth/me`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async changePassword(currentPassword, newPassword) {
    const response = await fetch(`${API_URL}/auth/change-password`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ currentPassword, newPassword })
    });

    // A password change signs out every other session; this one carries on
    // with the fresh token the server returns.
    const data = await this.handleResponse(response);
    if (data?.token) this.setToken(data.token);
    return data;
  }

  async forgotPassword(email) {
    const response = await fetch(`${API_URL}/auth/forgot-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email })
    });
    return this.handleResponse(response);
  }

  async resetPassword(token, newPassword) {
    const response = await fetch(`${API_URL}/auth/reset-password`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, newPassword })
    });
    return this.handleResponse(response);
  }

  async updateUserPreferences(preferences) {
    const response = await fetch(`${API_URL}/auth/update-preferences`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(preferences)
    });

    return this.handleResponse(response);
  }

  // PROFILE ENDPOINTS (we'll add these to backend next)
  async searchProfiles(filters = {}) {
    const queryParams = toQuery(filters);
    // Use the authenticated search endpoint that enforces location-based restrictions
    const response = await fetch(`${API_URL}/profiles/search?${queryParams}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Search by description: a sentence → the filters it means (backend services/searchAsk).
  // `today`: the member's own date, YYYY-MM-DD ("next month" is theirs, not the server's).
  async askSearch(q, today) {
    const response = await fetch(`${API_URL}/search/ask`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ q, today })
    });
    return this.handleResponse(response);
  }

  // Tour > Calendar Matches over the whole network (server-side rule).
  async getCalendarMatches(profileId) {
    const response = await fetch(`${API_URL}/profiles/calendar-matches?profileId=${encodeURIComponent(profileId)}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async getTravelFeed(profileId, page = 0, filters = {}) {
    const params = new URLSearchParams({ profileId, page: String(page) });
    if (filters.roles?.length) params.set('roles', filters.roles.join(','));
    if (filters.genres?.length) params.set('genres', filters.genres.join(','));
    if (filters.zone) params.set('zone', filters.zone);
    if (filters.country) params.set('country', filters.country);
    if (filters.from) params.set('from', filters.from);
    if (filters.to) params.set('to', filters.to);
    const response = await fetch(`${API_URL}/profiles/travel-feed?${params}`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  // Search globe, Travelling view: trips and tours overlapping [from, to].
  async getOnTheRoad(profileId, from, to) {
    const params = new URLSearchParams({ profileId, from, to });
    const response = await fetch(`${API_URL}/profiles/on-the-road?${params}`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  async getProfileSuggestions(profileId) {
    const response = await fetch(`${API_URL}/profiles/suggestions?profileId=${encodeURIComponent(profileId || '')}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getSimilarProfiles(profileId, viewerProfileId) {
    const qs = viewerProfileId ? `?viewerProfileId=${encodeURIComponent(viewerProfileId)}` : '';
    const response = await fetch(`${API_URL}/profiles/${profileId}/similar${qs}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async lookupVenues(q) {
    const response = await fetch(`${API_URL}/profiles/venues/lookup?q=${encodeURIComponent(q)}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async uploadAvatar(profileId, blob, largeBlob = null) {
    const formData = new FormData();
    formData.append('avatar', blob, 'avatar.webp');
    if (largeBlob) formData.append('avatarLarge', largeBlob, 'avatar-large.webp');
    const headers = {};
    if (this.token) headers['Authorization'] = `Bearer ${this.token}`;
    const response = await fetch(`${API_URL}/profiles/${profileId}/avatar`, {
      method: 'POST',
      headers, // no Content-Type — the browser sets the multipart boundary
      body: formData,
    });
    return this.handleResponse(response);
  }

  async getProfileConnections(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/connections`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async getProfileGigs(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/gigs`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async getProfileLikers(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/likers`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  async getAchievements(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/achievements`, {
      method: 'GET',
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  async getMyInvitations() {
    const response = await fetch(`${API_URL}/invitations/mine`, {
      method: 'GET',
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  async createMyInvitation({ email, role, currentProfileId }) {
    const response = await fetch(`${API_URL}/invitations/mine`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ email, role, currentProfileId })
    });
    return this.handleResponse(response);
  }

  // ---- News feed ----
  async getFeed({ profileId, cursor, lang, area } = {}) {
    const params = new URLSearchParams();
    if (area) params.set('area', area); // TORA News area; member posts are never filtered
    if (profileId) params.set('profileId', profileId);
    if (cursor) params.set('cursor', cursor);
    if (lang) params.set('lang', lang); // official posts serve per-language text
    const response = await fetch(`${API_URL}/posts?${params}`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  async createPost({ profileId, text, image }) {
    const response = await fetch(`${API_URL}/posts`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, text, image }),
    });
    return this.handleResponse(response);
  }

  async getLinkPreview(url) {
    const response = await fetch(`${API_URL}/posts/link-preview`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ url }),
    });
    return this.handleResponse(response);
  }

  async deletePost(postId, profileId) {
    const response = await fetch(`${API_URL}/posts/${postId}`, {
      method: 'DELETE',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async updatePost(postId, profileId, text) {
    const response = await fetch(`${API_URL}/posts/${postId}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, text }),
    });
    return this.handleResponse(response);
  }

  async updateComment(postId, commentId, profileId, text) {
    const response = await fetch(`${API_URL}/posts/${postId}/comments/${commentId}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, text }),
    });
    return this.handleResponse(response);
  }

  async deleteComment(postId, commentId, profileId) {
    const response = await fetch(`${API_URL}/posts/${postId}/comments/${commentId}`, {
      method: 'DELETE',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async togglePostLike(postId, profileId) {
    const response = await fetch(`${API_URL}/posts/${postId}/like`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async getPostComments(postId, { cursor } = {}) {
    const params = new URLSearchParams();
    if (cursor) params.set('cursor', cursor);
    const response = await fetch(`${API_URL}/posts/${postId}/comments?${params}`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  async createPostComment(postId, { profileId, text }) {
    const response = await fetch(`${API_URL}/posts/${postId}/comments`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, text }),
    });
    return this.handleResponse(response);
  }

  // --- Safety: blocks + reports (App Review guideline 1.2) ---------------
  // ---- Agency organisations ----
  async getOrganisation() {
    const response = await fetch(`${API_URL}/organisations/me`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** A verified agent starts their agency alone and is its admin (name: the typed one, else their agency name). */
  async createOrganisation(name) {
    const response = await fetch(`${API_URL}/organisations`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(name ? { name } : {}) });
    return this.handleResponse(response);
  }
  async suggestOrganisation() {
    const response = await fetch(`${API_URL}/organisations/suggest`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async inviteToOrganisation(email) {
    const response = await fetch(`${API_URL}/organisations/invites`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ email }) });
    return this.handleResponse(response);
  }
  async revokeOrganisationInvite(memberId) {
    const response = await fetch(`${API_URL}/organisations/invites/${memberId}`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async respondOrganisationInvite(memberId, accept) {
    const response = await fetch(`${API_URL}/organisations/invites/${memberId}/${accept ? 'accept' : 'decline'}`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  // organisationId: the agency on a profile card; omitted = the server's own suggestion.
  async requestToJoinOrganisation(organisationId) {
    const response = await fetch(`${API_URL}/organisations/requests`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(organisationId ? { organisationId } : {}) });
    return this.handleResponse(response);
  }
  // Free agent plan: choose the one roster artist that stays active.
  async setFreeActiveArtist(agentProfileId, artistProfileId) {
    const response = await fetch(`${API_URL}/profiles/${agentProfileId}/free-active-artist`, { method: 'PUT', headers: this.getHeaders(), body: JSON.stringify({ artistProfileId }) });
    return this.handleResponse(response);
  }
  async getAgencyTeam(organisationId) {
    const response = await fetch(`${API_URL}/organisations/${organisationId}/team`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async getAgencyOfProfile(profileId) {
    const response = await fetch(`${API_URL}/organisations/of/${profileId}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async withdrawOrganisationRequest() {
    const response = await fetch(`${API_URL}/organisations/requests/mine`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async decideOrganisationMember(memberId, action) {
    const response = await fetch(`${API_URL}/organisations/members/${memberId}/${action}`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async removeOrganisationMember(memberId) {
    const response = await fetch(`${API_URL}/organisations/members/${memberId}`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async renameOrganisation(name) {
    const response = await fetch(`${API_URL}/organisations/me`, { method: 'PATCH', headers: this.getHeaders(), body: JSON.stringify({ name }) });
    return this.handleResponse(response);
  }
  async setOrganisationImage(image) {
    const response = await fetch(`${API_URL}/organisations/me/image`, { method: 'PUT', headers: this.getHeaders(), body: JSON.stringify({ image }) });
    return this.handleResponse(response);
  }
  async dissolveOrganisation() {
    const response = await fetch(`${API_URL}/organisations/me`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  // ---- Document templates (invoices / contracts in the member's own files) ----
  /** POST multipart `files` + fields; returns parsed JSON. */
  async postForm(path, { files = [], ...fields }) {
    const form = new FormData();
    for (const f of files) form.append('files', f);
    for (const [k, v] of Object.entries(fields)) if (v !== undefined && v !== null) form.append(k, v);
    const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: this.getAuthHeaders(), body: form });
    return this.handleResponse(response);
  }
  /** A PDF response as a blob URL for an in-app preview. */
  async pdfBlob(path, body) {
    const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body || {}) });
    if (!response.ok) return this.handleResponse(response);
    return URL.createObjectURL(await response.blob());
  }
  templatesApi(base) {
    return {
      list: (profileId) => fetch(`${API_URL}${base(profileId)}`, { headers: this.getHeaders() }).then((r) => this.handleResponse(r)),
      add: (profileId, { files, kind, name }) => this.postForm(`${base(profileId)}/templates`, { files, kind, name }),
      update: (profileId, id, body) => fetch(`${API_URL}${base(profileId)}/templates/${id}`, { method: 'PUT', headers: this.getHeaders(), body: JSON.stringify(body) }).then((r) => this.handleResponse(r)),
      remove: (profileId, id) => fetch(`${API_URL}${base(profileId)}/templates/${id}`, { method: 'DELETE', headers: this.getHeaders() }).then((r) => this.handleResponse(r)),
      setDefault: (profileId, id) => fetch(`${API_URL}${base(profileId)}/templates/${id}/default`, { method: 'POST', headers: this.getHeaders() }).then((r) => this.handleResponse(r)),
      sample: (profileId, id) => this.pdfBlob(`${base(profileId)}/templates/${id}/sample`),
      fileUrl: (profileId, id) => `${API_URL}${base(profileId)}/templates/${id}/file`,
    };
  }
  get invoiceTemplates() { return this._invoiceTemplates ||= this.templatesApi((id) => `/invoices/profile/${id}`); }
  get contractTemplates() { return this._contractTemplates ||= this.templatesApi((id) => `/contract-templates/${id}`); }

  // ---- Invoices in the member's own style ----
  async getInvoiceProfile(profileId) {
    const response = await fetch(`${API_URL}/invoices/profile/${profileId}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async learnInvoiceProfile(profileId, files) {
    return this.postPdfs(`/invoices/profile/${profileId}/learn`, 'invoices', files);
  }
  /** Upload past PDFs for one of the AI readers. */
  async postPdfs(path, field, files) {
    const form = new FormData();
    for (const f of files) form.append(field, f);
    const response = await fetch(`${API_URL}${path}`, { method: 'POST', headers: this.getAuthHeaders(), body: form });
    return this.handleResponse(response);
  }
  async saveInvoiceProfile(profileId, profile) {
    const response = await fetch(`${API_URL}/invoices/profile/${profileId}`, { method: 'PUT', headers: this.getHeaders(), body: JSON.stringify({ profile }) });
    return this.handleResponse(response);
  }
  /** Returns { blobUrl, number, amount, currency, defaults } for an in-app preview (defaults = what the booking says for the editable fields). */
  async previewInvoice(body) {
    const response = await fetch(`${API_URL}/invoices/preview`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body) });
    if (!response.ok) return this.handleResponse(response);
    const blob = await response.blob();
    let defaults = {};
    try { defaults = JSON.parse(decodeURIComponent(response.headers.get('X-Invoice-Defaults') || '%7B%7D')); } catch { /* an older server: no defaults */ }
    return { blobUrl: URL.createObjectURL(blob), number: response.headers.get('X-Invoice-Number'), amount: Number(response.headers.get('X-Invoice-Amount')), currency: response.headers.get('X-Invoice-Currency'), defaults };
  }
  async issueInvoice(body) {
    const response = await fetch(`${API_URL}/invoices/issue`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body) });
    return this.handleResponse(response);
  }

  // ---- Contract templates in the member's own words ----
  async getContractTemplate(profileId) {
    const response = await fetch(`${API_URL}/contract-templates/${profileId}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async learnContractTemplate(profileId, files) {
    return this.postPdfs(`/contract-templates/${profileId}/learn`, 'contracts', files);
  }
  async saveContractTemplate(profileId, template) {
    const response = await fetch(`${API_URL}/contract-templates/${profileId}`, { method: 'PUT', headers: this.getHeaders(), body: JSON.stringify({ template }) });
    return this.handleResponse(response);
  }
  async draftContract(profileId, dealId, templateId) {
    const response = await fetch(`${API_URL}/contract-templates/draft`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ profileId, dealId, templateId }) });
    return this.handleResponse(response);
  }
  /** `change` = { sections, instruction } for a clause draft, { paragraphs, instruction } for a Word one. */
  async editContractDraft(profileId, dealId, change, templateId) {
    const response = await fetch(`${API_URL}/contract-templates/draft/edit`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ profileId, dealId, templateId, ...change }) });
    return this.handleResponse(response);
  }
  /** Stores the PDF and returns { documentId, documentUrl, documentTitle } — or, with preview: true, a blob URL of the PDF. */
  async renderContractDraft(profileId, dealId, { preview, ...draft }, templateId) {
    const body = { profileId, dealId, templateId, ...draft };
    if (preview) return this.pdfBlob('/contract-templates/draft/render', { ...body, preview: true });
    const response = await fetch(`${API_URL}/contract-templates/draft/render`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body) });
    return this.handleResponse(response);
  }

  // ---- Calendar feed + external calendar imports ----
  async getCalendarSettings(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async enableCalendarFeed(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/feed`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async disableCalendarFeed(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/feed`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async addCalendarImport(profileId, url, label) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/imports`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ url, label }) });
    return this.handleResponse(response);
  }
  async removeCalendarImport(profileId, importId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/imports/${importId}`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  async syncCalendarImports(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/imports/sync`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** Open dates in the private subscribe link on/off. */
  async setCalendarFeedOptions(profileId, { showAvailable }) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/feed`, { method: 'PATCH', headers: this.getHeaders(), body: JSON.stringify({ showAvailable }) });
    return this.handleResponse(response);
  }
  /** Recognised gigs / trips waiting for a decision (+ unread count, roster for agents). */
  async getCalendarReview(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/review`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** Read the unread events now (Yearly). */
  async classifyCalendar(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/review/classify`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** { action: 'confirm'|'dismiss', kind?, artistProfileId?, city?, country?, venue? } → { event, target }. */
  async decideCalendarEvent(profileId, eventId, body) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/events/${eventId}`, { method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body) });
    return this.handleResponse(response);
  }
  /** The account agrees that Claude reads its imported calendar events (asked once, server-side). */
  async recordCalendarAiConsent(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/ai-consent`, { method: 'POST', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** The account withdraws that consent: recognition stops reading its events until it agrees again. */
  async revokeCalendarAiConsent(profileId) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/ai-consent`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }
  /** Open / close days by change ({ add, remove } day lists), applied to the stored set → { availableDates }. */
  async changeAvailableDates(profileId, { add = [], remove = [] }) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/available-dates`, { method: 'PATCH', headers: this.getHeaders(), body: JSON.stringify({ add, remove }), keepalive: true }); // keepalive: finishes even if the app is closed meanwhile
    return this.handleResponse(response);
  }
  /** Add, edit or remove trips ({ add, update, remove }, utils/trips), applied to the stored ones → { travelSchedule }. */
  async changeTravelSchedule(profileId, change) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/travel-schedule`, { method: 'PATCH', headers: this.getHeaders(), body: JSON.stringify(change) });
    return this.handleResponse(response);
  }
  /** The owner's imported events touching [from, to] (YYYY-MM-DD, inclusive). */
  async getCalendarEvents(profileId, from, to) {
    const response = await fetch(`${API_URL}/calendar/${profileId}/events?from=${from}&to=${to}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async getBlocks() {
    const response = await fetch(`${API_URL}/blocks`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async blockMember(profileId) {
    const response = await fetch(`${API_URL}/blocks`, {
      method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async unblockMember(userId) {
    const response = await fetch(`${API_URL}/blocks/${userId}`, { method: 'DELETE', headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async sendReport({ targetType, targetId, reason, note, reporterProfileId }) {
    const response = await fetch(`${API_URL}/reports`, {
      method: 'POST', headers: this.getHeaders(),
      body: JSON.stringify({ targetType, targetId, reason, note, reporterProfileId }),
    });
    return this.handleResponse(response);
  }

  async reportPost(postId, { profileId, reason, note }) {
    const response = await fetch(`${API_URL}/posts/${postId}/report`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, reason, note }),
    });
    return this.handleResponse(response);
  }

  // ---- Billing (Stripe) ----
  // withdrawalWaiver: the EU 14-day waiver was ticked (required for EUR).
  // A plan change answers { needsConfirm, amountDue } and charges nothing
  // until called again with confirmChange + that amount as expectedAmount.
  async startSubscription({ profileId, interval, billingAddress, withdrawalWaiver, confirmChange, expectedAmount }) {
    const response = await fetch(`${API_URL}/billing/subscribe`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({
        profileId, interval, billingAddress,
        ...(withdrawalWaiver ? { withdrawalWaiver: true } : {}),
        ...(confirmChange ? { confirmChange: true, expectedAmount } : {}),
      }),
    });
    return this.handleResponse(response);
  }

  // Answers { kind, completed, pending? }; 400 PAYMENT_NOT_COMPLETED when it did not go through.
  async refreshSubscription({ profileId, subscriptionId, paymentIntentId, setupIntentId }) {
    const response = await fetch(`${API_URL}/billing/refresh`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, subscriptionId, paymentIntentId, setupIntentId }),
    });
    return this.handleResponse(response);
  }

  async purchaseExtra({ profileId, item, withdrawalWaiver }) {
    const response = await fetch(`${API_URL}/billing/extras`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, item, ...(withdrawalWaiver ? { withdrawalWaiver: true } : {}) }),
    });
    return this.handleResponse(response);
  }

  async openBillingPortal({ profileId, returnUrl }) {
    const response = await fetch(`${API_URL}/billing/portal`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, returnUrl }),
    });
    return this.handleResponse(response);
  }

  // WEB PUSH
  async getVapidPublicKey() {
    const response = await fetch(`${API_URL}/push/vapid-public-key`);
    return this.handleResponse(response);
  }

  async subscribePush(subscription) {
    const response = await fetch(`${API_URL}/push/subscribe`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ subscription }),
    });
    return this.handleResponse(response);
  }

  async getPushPrefs() {
    const response = await fetch(`${API_URL}/push/prefs`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  // ---- Beta tasks & feedback (routes 404 outside the beta env) ----
  async betaUpdateTask(code, payload) {
    const response = await fetch(`${API_URL}/beta/tasks/${code}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });
    return this.handleResponse(response);
  }

  async betaSendFeedback(payload) {
    const response = await fetch(`${API_URL}/beta/feedback`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(payload),
    });
    return this.handleResponse(response);
  }

  async markPwaInstalled() {
    const response = await fetch(`${API_URL}/auth/pwa-installed`, {
      method: 'POST',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  // Activation checklist: this profile has opened the Tour tab (first visit only, server-side).
  async markTourVisited(profileId) {
    const response = await fetch(`${API_URL}/auth/visited-tour`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async setPushPrefs(prefs) {
    const response = await fetch(`${API_URL}/push/prefs`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ prefs }),
    });
    return this.handleResponse(response);
  }

  async unsubscribePush(endpoint) {
    const response = await fetch(`${API_URL}/push/unsubscribe`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ endpoint }),
    });
    return this.handleResponse(response);
  }

  // With an interval it also quotes what a checkout at that interval would
  // charge, and when (or the plan-change preview on a live subscription).
  async getBillingStatus(profileId, interval) {
    const qs = new URLSearchParams({ profileId, ...(interval ? { interval } : {}) });
    const response = await fetch(`${API_URL}/billing/status?${qs}`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return normalizeBillingStatus(await this.handleResponse(response));
  }

  // Undo a pending cancel: the subscription renews again.
  async resumeSubscription(profileId) {
    const response = await fetch(`${API_URL}/billing/resume`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async cancelSubscription(profileId) {
    const response = await fetch(`${API_URL}/billing/cancel`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId }),
    });
    return this.handleResponse(response);
  }

  async getProfileReach(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/reach`, {
      method: 'GET',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  // `from`: where the viewer opened it (Insights; backend services/profileReach VIEW_SOURCES).
  async getProfile(profileId, viewerProfileId, from) {
    const qs = viewerProfileId ? `?${toQuery({ viewerProfileId, from })}` : '';
    const response = await fetch(`${API_URL}/profiles/${profileId}${qs}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Who an offer for this artist can go to: { agents, agentOnly }.
  async getOfferRoute(artistProfileId) {
    const response = await fetch(`${API_URL}/profiles/${artistProfileId}/offer-route`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async updateProfile(profileId, profileData) {
    const response = await fetch(`${API_URL}/profiles/${profileId}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(profileData)
    });

    return this.handleResponse(response);
  }

  // One change to a document library, the member's own or a represented
  // artist's: put, rename or removeId (see utils/documentLibrary).
  async changeLibrary(profileId, change) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/library`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(change)
    });

    return this.handleResponse(response);
  }

  // Public page (torahub.io/@slug): settings + exactly what a visitor sees.
  async getPublicPage(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/public`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async updatePublicPage(profileId, changes) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/public`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(changes),
    });
    return this.handleResponse(response);
  }

  // "Paste one link, we fill in the rest" — kind: 'set' | 'release' | 'video'.
  async previewMediaLink(profileId, url, kind) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/media-preview`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ url, kind }),
    });
    return this.handleResponse(response);
  }

  // "Fill with Claude": a draft from links / text / files (data URLs). Nothing is saved.
  async fillProfile(profileId, body) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/fill`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(body),
    });
    return this.handleResponse(response);
  }

  async createProfile(profileData) {
    const response = await fetch(`${API_URL}/profiles`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(profileData)
    });

    return this.handleResponse(response);
  }

  // Self-service account deletion — password re-check server-side.
  async deleteAccount(password) {
    const response = await fetch(`${API_URL}/auth/account`, {
      method: 'DELETE',
      headers: this.getHeaders(),
      body: JSON.stringify({ password })
    });
    return this.handleResponse(response);
  }

  async deleteProfile(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getProfileAvatar(profileId) {
    const response = await fetch(`${API_URL}/profiles/${profileId}/avatar`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Travel panel: the rules (the app falls back to its bundled copy), members'
  // reports on them, and the official account's review page.
  async getTravelRules() {
    return this.handleResponse(await fetch(`${API_URL}/travel/rules`, { headers: this.getHeaders() }));
  }

  async reportTravelRule({ profileId, dealId, country, reason, note }) {
    return this.handleResponse(await fetch(`${API_URL}/travel/reports`, {
      method: 'POST', headers: this.getHeaders(), body: JSON.stringify({ profileId, dealId, country, reason, note }),
    }));
  }

  async getTravelReview() {
    return this.handleResponse(await fetch(`${API_URL}/travel/admin`, { headers: this.getHeaders() }));
  }

  async travelReviewAction(path, body = {}) {
    return this.handleResponse(await fetch(`${API_URL}/travel/admin/${path}`, {
      method: 'POST', headers: this.getHeaders(), body: JSON.stringify(body),
    }));
  }

  async getActionSummary(profileId, { artistProfileId } = {}) {
    const url = new URL(`${API_URL}/profiles/${profileId}/action-summary`);
    if (artistProfileId) url.searchParams.set('artistProfileId', artistProfileId);
    const response = await fetch(url.toString(), {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  /** `liked`: what it should become, so a repeat after a lost answer can't undo it. */
  async toggleLike(fromProfileId, toProfileId, liked) {
    const response = await fetch(`${API_URL}/connections/like/${toProfileId}`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ fromProfileId, liked })
    });

    return this.handleResponse(response);
  }

  async sendConnectionRequest(from, to, message = '') {
    const response = await fetch(`${API_URL}/connections/request`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ from, to, message })
    });

    return this.handleResponse(response);
  }

  async acceptConnectionRequest(requestId) {
    const response = await fetch(`${API_URL}/connections/accept/${requestId}`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async declineConnectionRequest(requestId) {
    const response = await fetch(`${API_URL}/connections/decline/${requestId}`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async removeConnection(fromProfileId, toProfileId) {
    const response = await fetch(`${API_URL}/connections/remove/${toProfileId}`, {
      method: 'DELETE',
      headers: this.getHeaders(),
      body: JSON.stringify({ fromProfileId })
    });

    return this.handleResponse(response);
  }

  async getLikedProfiles(profileId) {
    const response = await fetch(`${API_URL}/connections/liked/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getConnectedProfiles(profileId) {
    const response = await fetch(`${API_URL}/connections/connections/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getSentRequests(profileId) {
    const response = await fetch(`${API_URL}/connections/sent-requests/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getReceivedRequests(profileId) {
    const response = await fetch(`${API_URL}/connections/received-requests/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getLikers(profileId) {
    const response = await fetch(`${API_URL}/connections/likers/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // OPTIMIZED: Get all profile data in one request
  async getProfileData(profileId) {
    const response = await fetch(`${API_URL}/connections/profile-data/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getNotifications(profileId) {
    const response = await fetch(`${API_URL}/connections/notifications/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async markNotificationsRead(profileId, ids) {
    const response = await fetch(`${API_URL}/connections/notifications/${profileId}/read`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(ids ? { ids } : {})
    });

    return this.handleResponse(response);
  }

  async clearNotifications(profileId) {
    const response = await fetch(`${API_URL}/connections/notifications/${profileId}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // REPRESENTATION REQUEST ENDPOINTS
  async sendRepresentationRequest(fromProfileId, toProfileId, message = '') {
    const response = await fetch(`${API_URL}/connections/representation-request`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ fromProfileId, toProfileId, message })
    });

    return this.handleResponse(response);
  }

  async acceptRepresentationRequest(requestId) {
    const response = await fetch(`${API_URL}/connections/accept-representation/${requestId}`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // The backend has one route per request type; callers hold the request object.
  acceptRequestByType(request) {
    return request.type === 'REPRESENTATION_REQUEST' ? this.acceptRepresentationRequest(request.id) : this.acceptConnectionRequest(request.id);
  }

  declineRequestByType(request) {
    return request.type === 'REPRESENTATION_REQUEST' ? this.declineRepresentationRequest(request.id) : this.declineConnectionRequest(request.id);
  }

  async declineRepresentationRequest(requestId) {
    const response = await fetch(`${API_URL}/connections/decline-representation/${requestId}`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Cancels an accepted representation in either direction. Pass agentId
  // when called from the artist side (removing their agent) or artistId
  // when called from the agent side (removing one of their artists). The
  // backend routes to the same handler — it identifies who the caller is
  // from currentProfileId and treats the other field as the counterparty.
  // alsoUnverify: when the artist's own confirmation is what verified this
  // agency, ending the representation can take that back in the same step.
  async cancelRepresentation({ agentId, artistId, currentProfileId, alsoUnverify }) {
    const response = await fetch(`${API_URL}/connections/cancel-representation`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentId, artistId, currentProfileId, alsoUnverify })
    });
    return this.handleResponse(response);
  }

  // Artist profiles an agent builds before the artist joins (backend
  // utils/artistDrafts): hidden from everyone else until the artist takes
  // the profile over with its invitation, or declines it.
  async createArtistDraft(agentProfileId, name) {
    const response = await fetch(`${API_URL}/artist-drafts`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId, name })
    });
    return this.handleResponse(response);
  }

  async getDraftInvite(artistId, agentProfileId) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}/invite?agentProfileId=${encodeURIComponent(agentProfileId)}`, {
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  // The artist's own details (name, email, phone): private, they become the account's.
  async saveDraftContact(artistId, agentProfileId, contact) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}/contact`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId, ...contact })
    });
    return this.handleResponse(response);
  }

  // TORA approves every draft before its link works.
  async submitArtistDraft(artistId, agentProfileId) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}/submit`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId })
    });
    return this.handleResponse(response);
  }

  async emailDraftInvite(artistId, agentProfileId, email) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}/invite/email`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId, email })
    });
    return this.handleResponse(response);
  }

  async renewDraftInvite(artistId, agentProfileId) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}/invite/renew`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId })
    });
    return this.handleResponse(response);
  }

  async deleteArtistDraft(artistId, agentProfileId) {
    const response = await fetch(`${API_URL}/artist-drafts/${artistId}?agentProfileId=${encodeURIComponent(agentProfileId)}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  // Adding an artist starts with their email: { status: 'free' | 'artist' |
  // 'applied' | 'taken' } (backend routes/artistDrafts addressOwner).
  async checkDraftEmail(agentProfileId, email) {
    const response = await fetch(`${API_URL}/artist-drafts/check-email`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId, email })
    });
    return this.handleResponse(response);
  }

  // An artist already on TORA (or who applied) gets a representation request
  // instead of a new profile: { status: 'sent' | 'waiting' } (waiting: it goes
  // out when TORA accepts their application).
  async requestRepresentationByEmail(agentProfileId, email) {
    const response = await fetch(`${API_URL}/artist-drafts/representation-by-email`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ agentProfileId, email })
    });
    return this.handleResponse(response);
  }

  // The agent's representation requests still unanswered: { sent: [{ requestId,
  // artist: { id, name, avatar } }], waiting: [{ email }] } (waiting: held for
  // an application TORA has not accepted).
  async getMyRepresentationRequests(agentProfileId) {
    const response = await fetch(`${API_URL}/artist-drafts/requests?agentProfileId=${encodeURIComponent(agentProfileId)}`, {
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  // The agents asking to represent this artist profile, still unanswered:
  // { requests: [{ requestId, createdAt, agent: { id, name, avatar, agencyName, city } }] }.
  async getRepresentationRequests(profileId) {
    const response = await fetch(`${API_URL}/connections/representation-requests/${profileId}`, {
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  // Signup: what an invitation code holds (no session). An unknown, used or
  // expired code answers 404 { valid: false }, a burst of guesses 429.
  async validateInvitation(code) {
    const response = await fetch(`${API_URL}/invitations/validate/${encodeURIComponent(code)}`);
    return this.handleResponse(response);
  }

  // A member applies for another role on their account (Add a profile).
  async applyForProfile(body) {
    const response = await fetch(`${API_URL}/invitations/apply`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(body)
    });
    return this.handleResponse(response);
  }

  // The artist turns down the profile an agent built for them (no session).
  async declineInvitation(code) {
    const response = await fetch(`${API_URL}/invitations/decline/${encodeURIComponent(code)}`, { method: 'POST' });
    return this.handleResponse(response);
  }

  async getConnectionRequest(requestId) {
    const response = await fetch(`${API_URL}/connections/request/${requestId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // MESSAGE ENDPOINTS
  async issueVerifyCode(profileId) {
    const response = await fetch(`${API_URL}/verification/issue-code`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });
    return this.handleResponse(response);
  }

  async markVerificationSent(profileId) {
    const response = await fetch(`${API_URL}/verification/mark-sent`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });
    return this.handleResponse(response);
  }

  // --- Agent verification: work email at the agency's own domain -----------
  async startEmailVerification(profileId, email) {
    const response = await fetch(`${API_URL}/verification/email/start`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, email }),
    });
    return this.handleResponse(response);
  }

  async confirmEmailVerification(profileId, code) {
    const response = await fetch(`${API_URL}/verification/email/confirm`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, code }),
    });
    return this.handleResponse(response);
  }

  // --- Agent verification: an artist who already knows them ----------------
  // Purpose-built: only artists eligible to vouch, no premium-search location
  // rules (the artist an agent needs is usually in another market).
  async searchVouchCandidates(profileId, q) {
    const response = await fetch(
      `${API_URL}/verification/vouch/candidates?profileId=${encodeURIComponent(profileId)}&q=${encodeURIComponent(q)}`,
      { method: 'GET', headers: this.getHeaders() }
    );
    return this.handleResponse(response);
  }

  async requestVouch(profileId, artistProfileId, message) {
    const response = await fetch(`${API_URL}/verification/vouch/request`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, artistProfileId, message }),
    });
    return this.handleResponse(response);
  }

  async getReceivedVouches(profileId) {
    const response = await fetch(
      `${API_URL}/verification/vouch/received?profileId=${encodeURIComponent(profileId)}`,
      { method: 'GET', headers: this.getHeaders() }
    );
    return this.handleResponse(response);
  }

  // confirm=false both declines a pending request AND withdraws a previous
  // confirmation — the artist can change their mind either way.
  async respondToVouch(vouchId, confirm) {
    const response = await fetch(`${API_URL}/verification/vouch/${vouchId}/respond`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ confirm }),
    });
    return this.handleResponse(response);
  }

  async getUnreadCount(profileId) {
    const response = await fetch(`${API_URL}/messages/unread-count?profileId=${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getConversations(profileId) {
    const response = await fetch(`${API_URL}/messages/conversations/${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getMessageThread(profileId, otherProfileId, { before } = {}) {
    const qs = before ? `?before=${encodeURIComponent(before)}` : '';
    const response = await fetch(`${API_URL}/messages/thread/${profileId}/${otherProfileId}${qs}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Translate a chat message or bio into the viewer's app language (server-side: Claude with consent, else DeepL).
  // Source language is auto-detected. Throws with error.response.status === 503
  // when the feature is unavailable (no translation engine on the backend), which
  // the caller uses to hide the Translate affordance for the session.
  // ai: the member agreed to Anthropic (utils/aiConsent translateWithConsent).
  async translateMessage(text, targetLang, { ai = false } = {}) {
    const response = await fetch(`${API_URL}/messages/translate`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ text, targetLang, ai })
    });

    return this.handleResponse(response);
  }

  // kind: optional structured meaning the backend whitelists
  // ('contractModification'); text stays the sender's own words.
  async sendMessage(from, to, text, connectionRequestId = null, kind = null) {
    const response = await fetch(`${API_URL}/messages/send`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ from, to, text, connectionRequestId, ...(kind ? { kind } : {}) })
    });

    return this.handleResponse(response);
  }

  async sendDocumentMessage(messageData) {
    const response = await fetch(`${API_URL}/messages/send-document`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(messageData)
    });

    return this.handleResponse(response);
  }

  // Upload an ad-hoc file (PDF or image) for the chat paperclip's
  // "Other file" slot. Returns { fileUrl, storagePath, fileSize,
  // originalName, contentType } — pass fileUrl + originalName to
  // sendDocumentMessage as documentAttachment.
  async uploadChatAttachment(file, profileId) {
    const formData = new FormData();
    formData.append('file', file);
    formData.append('profileId', profileId);
    const token = localStorage.getItem('token');
    const response = await fetch(`${API_URL}/messages/upload-chat-attachment`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: formData,
    });
    return this.handleResponse(response);
  }

  // Resolve short URLs to full URLs
  async resolveUrl(url) {
    const response = await fetch(`${API_URL}/resolve-url`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ url })
    });

    return this.handleResponse(response);
  }

  // Deals / Bookings
  async createDeal(dealData) {
    const response = await fetch(`${API_URL}/deals`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(dealData)
    });

    return this.handleResponse(response);
  }

  // A booking offer by email to an artist not on TORA (server: routes/externalOffers.js).
  async sendExternalOffer(offerData) {
    const response = await fetch(`${API_URL}/external-offers`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(offerData)
    });
    return this.handleResponse(response);
  }

  async getExternalOffers(initiatorProfileId) {
    const response = await fetch(`${API_URL}/external-offers?${toQuery({ initiatorProfileId })}`, { headers: this.getHeaders() });
    return this.handleResponse(response);
  }

  async withdrawExternalOffer(offerId, initiatorProfileId) {
    const response = await fetch(`${API_URL}/external-offers/${offerId}?${toQuery({ initiatorProfileId })}`, {
      method: 'DELETE',
      headers: this.getHeaders()
    });
    return this.handleResponse(response);
  }

  async getDeals(filters = {}) {
    const queryParams = toQuery(filters);
    const url = queryParams ? `${API_URL}/deals?${queryParams}` : `${API_URL}/deals`;

    const response = await fetch(url, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // profileId is required by the backend: ?tour= narrows the caller's OWN deals
  // to one tour, it does not grant access to everyone's.
  async getDealsForTour(tourId, profileId) {
    const response = await fetch(`${API_URL}/deals?tour=${tourId}&profileId=${profileId}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getDeal(dealId, profileId) {
    const url = profileId
      ? `${API_URL}/deals/${dealId}?profileId=${profileId}`
      : `${API_URL}/deals/${dealId}`;

    const response = await fetch(url, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // `offerSeen` (utils/bookingStatus.js): the offer on the member's screen.
  async acceptDeal(dealId, profileId, offerSeen) {
    const response = await fetch(`${API_URL}/deals/${dealId}/accept`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, offerSeen })
    });

    return this.handleResponse(response);
  }

  async declineDeal(dealId, profileId, reason, offerSeen) {
    const response = await fetch(`${API_URL}/deals/${dealId}/decline`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, reason, offerSeen })
    });

    return this.handleResponse(response);
  }

  async counterDeal(dealId, counterData) {
    const response = await fetch(`${API_URL}/deals/${dealId}/counter`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(counterData)
    });

    return this.handleResponse(response);
  }

  // Takes back a counter-offer nobody answered: the offer before it stands again.
  async withdrawCounter(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/withdraw-counter`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  async deleteDeal(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}`, {
      method: 'DELETE',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  // Event-venue consent: the tagged TORA venue confirms/declines an event a
  // promoter wants to hold in their room (eventVenueId === this profile).
  async confirmEventVenue(dealId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/confirm-venue`, {
      method: 'PUT',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async declineEventVenue(dealId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/decline-venue`, {
      method: 'PUT',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // Currency / Exchange Rate Endpoints
  async getCurrentRates() {
    const response = await fetch(`${API_URL}/currency/rates`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // BOOKING WORKFLOW ENDPOINTS
  async sendContract(dealId, profileId, documentData) {
    console.log('[API Service] sendContract called with:', {
      dealId,
      profileId,
      documentData
    });

    const payload = {
      profileId,
      documentId: documentData.id,
      documentUrl: documentData.url,
      documentTitle: documentData.title
    };

    console.log('[API Service] Sending payload:', payload);
    console.log('[API Service] Validation check:', {
      hasId: !!payload.documentId,
      hasUrl: !!payload.documentUrl,
      hasTitle: !!payload.documentTitle
    });

    const response = await fetch(`${API_URL}/deals/${dealId}/send-contract`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(payload)
    });

    return this.handleResponse(response);
  }

  async sendAndSignContract(dealId, profileId, documentData, signatureData) {
    const response = await fetch(`${API_URL}/deals/${dealId}/send-and-sign-contract`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({
        profileId,
        documentId: documentData.id,
        documentUrl: documentData.url,
        documentTitle: documentData.title,
        ...signatureData,
      }),
    });
    return this.handleResponse(response);
  }

  async skipContract(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/skip-contract`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  async unskipContract(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/unskip-contract`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  // An artist hands a booking they run themselves to one of their agents.
  async handDealToAgent(dealId, profileId, agentId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/hand-to-agent`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, agentId })
    });
    return this.handleResponse(response);
  }

  // The gig happened. Artist side only, and only once the date has passed.
  async completeDeal(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/complete`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  // The gig is off. Either party, reason required and recorded.
  async cancelDeal(dealId, profileId, reason) {
    const response = await fetch(`${API_URL}/deals/${dealId}/cancel`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, reason })
    });

    return this.handleResponse(response);
  }

  // The side owed the money closes the question out: 'settled' or 'waived'.
  async settlePayment(dealId, profileId, outcome, note) {
    const response = await fetch(`${API_URL}/deals/${dealId}/settle-payment`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, outcome, note })
    });

    return this.handleResponse(response);
  }

  async withdrawContract(dealId, profileId) {
    const response = await fetch(`${API_URL}/deals/${dealId}/withdraw-contract`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  async shareDocument(dealId, profileId, documentType, documentData) {
    const response = await fetch(`${API_URL}/deals/${dealId}/share-document`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({
        profileId,
        documentType,
        documentId: documentData.id,
        documentUrl: documentData.url,
        documentTitle: documentData.title
      })
    });

    return this.handleResponse(response);
  }

  async skipDocument(dealId, profileId, documentType) {
    const response = await fetch(`${API_URL}/deals/${dealId}/skip-document`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, documentType }),
    });
    return this.handleResponse(response);
  }

  // The booker's event photo (the flyer): an uploaded data URL, or null to remove it.
  async setEventImage(dealId, profileId, image) {
    const response = await fetch(`${API_URL}/deals/${dealId}/event-image`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, image }),
    });
    return this.handleResponse(response);
  }

  async resetDocument(dealId, profileId, documentType) {
    const response = await fetch(`${API_URL}/deals/${dealId}/reset-document`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, documentType }),
    });
    return this.handleResponse(response);
  }

  async confirmPaymentReceipt(dealId, profileId, type, index) {
    const response = await fetch(`${API_URL}/deals/${dealId}/confirm-payment-receipt`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId, type, index }),
    });
    return this.handleResponse(response);
  }

  async updatePayment(dealId, profileId, paymentData) {
    // Multipart upload — must include a proof file (PDF or image).
    const form = new FormData();
    form.append('profileId', profileId);
    if (paymentData.depositAmount != null) form.append('depositAmount', String(paymentData.depositAmount));
    if (paymentData.fullPayment) form.append('fullPayment', 'true');
    if (paymentData.paymentMethod) form.append('paymentMethod', paymentData.paymentMethod);
    if (paymentData.paymentNotes) form.append('paymentNotes', paymentData.paymentNotes);
    if (paymentData.proofFile) form.append('proof', paymentData.proofFile);

    // FormData sets its own Content-Type; let the browser handle it.
    const headers = {};
    const token = localStorage.getItem('token');
    if (token) headers.Authorization = `Bearer ${token}`;

    const response = await fetch(`${API_URL}/deals/${dealId}/update-payment`, {
      method: 'PUT',
      headers,
      body: form,
    });

    return this.handleResponse(response);
  }

  async convertCurrency(amount, fromCurrency, toCurrency) {
    const response = await fetch(`${API_URL}/currency/convert`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ amount, fromCurrency, toCurrency })
    });

    return this.handleResponse(response);
  }

  async updateExchangeRates() {
    const response = await fetch(`${API_URL}/currency/update-rates`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // TOUR ENDPOINTS
  async createTour(tourData) {
    const response = await fetch(`${API_URL}/tours/create`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(tourData)
    });

    return this.handleResponse(response);
  }

  async getTours(filters = {}) {
    const queryParams = new URLSearchParams();
    if (filters.zone) queryParams.append('zone', filters.zone);
    if (filters.genre) queryParams.append('genre', filters.genre);
    if (filters.role) queryParams.append('role', filters.role);
    if (filters.artistId) queryParams.append('artistId', filters.artistId);

    const response = await fetch(`${API_URL}/tours?${queryParams}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async getMyTours(profileId) {
    const qs = profileId ? `?profileId=${profileId}` : '';
    const response = await fetch(`${API_URL}/tours/my-tours${qs}`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async updateTour(tourId, tourData) {
    const response = await fetch(`${API_URL}/tours/${tourId}`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify(tourData)
    });

    return this.handleResponse(response);
  }

  async deleteTour(tourId) {
    const response = await fetch(`${API_URL}/tours/${tourId}`, {
      method: 'DELETE',
      headers: this.getHeaders(),
    });
    return this.handleResponse(response);
  }

  // Full up: stop taking proposals without cancelling the tour. Promoters keep
  // seeing it and can still register interest.
  async setTourOffersClosed(tourId, closed) {
    const response = await fetch(`${API_URL}/tours/${tourId}/close-offers`, {
      method: 'PUT',
      headers: this.getHeaders(),
      body: JSON.stringify({ closed }),
    });
    return this.handleResponse(response);
  }

  // TORA ASSISTANT
  async assistantChat(messages, profileId) {
    const response = await fetch(`${API_URL}/assistant/chat`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ messages, profileId })
    });

    return this.handleResponse(response);
  }

  // TOUR INTEREST ENDPOINTS
  async toggleTourInterest(tourId, profileId) {
    const response = await fetch(`${API_URL}/tours/${tourId}/interest`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ profileId })
    });

    return this.handleResponse(response);
  }

  async getTourInterests(tourId) {
    const response = await fetch(`${API_URL}/tours/${tourId}/interests`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async inviteTourInterest(tourId, interestId) {
    const response = await fetch(`${API_URL}/tours/${tourId}/interests/${interestId}/invite`, {
      method: 'POST',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  // TOUR PROPOSAL ENDPOINTS
  async createTourProposal(tourId, proposalData) {
    const response = await fetch(`${API_URL}/tours/${tourId}/proposals`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify(proposalData)
    });

    return this.handleResponse(response);
  }

  async getTourProposals(tourId) {
    const response = await fetch(`${API_URL}/tours/${tourId}/proposals`, {
      method: 'GET',
      headers: this.getHeaders()
    });

    return this.handleResponse(response);
  }

  async acceptTourProposal(proposalId, response) {
    const apiResponse = await fetch(`${API_URL}/tours/proposals/${proposalId}/accept`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ response })
    });

    return this.handleResponse(apiResponse);
  }

  async declineTourProposal(proposalId, response) {
    const apiResponse = await fetch(`${API_URL}/tours/proposals/${proposalId}/decline`, {
      method: 'POST',
      headers: this.getHeaders(),
      body: JSON.stringify({ response })
    });

    return this.handleResponse(apiResponse);
  }

  // Check if user is logged in
  isAuthenticated() {
    return !!this.token;
  }

  // Private topics of the live channels this account may listen to: { name: topic }.
  async getRealtimeTopics(names) {
    const response = await fetch(`${API_URL}/realtime/topics?names=${encodeURIComponent(names.join(','))}`, { headers: this.getHeaders() });
    return (await this.handleResponse(response)).topics;
  }
}

// Export single instance
const apiService = new ApiService();
export default apiService;