// The requests waiting for this profile's answer, as GET /connections/profile-data
// sends them: { requestId, profile, message, type, createdAt }, pending only. A
// venue's or promoter's filtered ones come in a list of their own.
export const receivedRequestsOf = (data) => [...(data?.requests || []), ...(data?.filteredRequests || [])].filter((r) => r?.profile?.id);

/** The request this profile sent, or undefined once it was answered or withdrawn. */
export const receivedFrom = (data, profileId) => receivedRequestsOf(data).find((r) => String(r.profile.id) === String(profileId));
