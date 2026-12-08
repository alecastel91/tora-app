import React, { useState } from 'react';
import { useAppContext } from '../contexts/AppContext';
import apiService from '../services/api';
import { downscaleImageToBlob } from '../utils/image';
import AvatarCropModal from '../components/common/AvatarCropModal';
import PhotoFocusModal, { DEFAULT_FOCUS } from '../components/common/PhotoFocusModal';

/* The main profile photo, one flow wherever it is changed (the profile
   header, Edit profile): picking a file opens the adjust step (pan/zoom/round
   mask), the cropped square and a larger uncropped copy upload together, then
   the member chooses what the wider crops (header, banner, cards) keep in
   frame. `modals` are portals — render them anywhere in the caller.
   `target` = { profile, onChange }: the photo of another profile (an agent
   editing an artist they represent) instead of the member's own. */
export default function useProfilePhoto(target = null) {
  const app = useAppContext();
  const user = target?.profile || app.user;
  const updateUser = target?.onChange || app.updateUser;
  const [file, setFile] = useState(null);
  // false | true (reframe the saved photo) | 'new' (a photo just uploaded:
  // framed from the default, never from the previous photo's framing).
  const [focusOpen, setFocusOpen] = useState(false);

  const onPick = (event) => {
    const picked = event.target.files[0];
    event.target.value = '';
    if (!picked || !user?.id) return;
    setFile(picked);
  };

  // The crop is already the server's 512px avatar size — upload as-is.
  // Errors propagate to the crop modal's inline error display.
  const onCropped = async (croppedBlob) => {
    const largeBlob = await downscaleImageToBlob(file, { maxDimension: 1600, quality: 0.85 }).catch(() => null);
    const response = await apiService.uploadAvatar(user.id, croppedBlob, largeBlob);
    // The multipart endpoint wraps the row: { profile }. An agent gets the
    // artist's editable fields only, here and below: a patch, not a row.
    updateUser(response.profile || response);
    setFile(null);
    setFocusOpen('new');
  };

  const saveFocus = async (avatarFocus) => {
    const res = await apiService.updateProfile(user.id, { avatarFocus });
    updateUser(res.profile || res);
    setFocusOpen(false);
  };

  const modals = (
    <>
      <AvatarCropModal file={file} onCancel={() => setFile(null)} onApply={onCropped} />
      <PhotoFocusModal
        open={!!focusOpen}
        src={user?.avatarLarge || user?.avatar}
        focus={focusOpen === 'new' ? DEFAULT_FOCUS : user?.avatarFocus}
        onCancel={() => setFocusOpen(false)}
        onSave={saveFocus}
      />
    </>
  );

  return { onPick, setFocusOpen, modals };
}
