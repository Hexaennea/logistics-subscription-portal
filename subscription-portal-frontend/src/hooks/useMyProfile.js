import { useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';
import { compressImage } from '../utils/compressImage';
import { errorMessage } from '../pages/technician/jobHelpers';

const PHOTO_URL = `${API_URL}/auth/me/photo`;
const config = () => ({ headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` } });

/** The signed-in user's own photo and joined date. Every place that shows them follows a change made in another. */
export default function useMyProfile() {
  const [profile, setProfile] = useState(null); // { photo, created_at, is_online }
  const [saving, setSaving] = useState(false);
  const [note, setNote] = useState(null); // { text, error }: what happened with the photo
  const photo = profile?.photo || null;

  useEffect(() => {
    let active = true;
    axios.get(`${API_URL}/auth/me/profile`, config())
      .then(res => { if (active) setProfile(res.data); })
      .catch(err => console.error('Failed to load the profile', err));
    const onPhoto = (e) => setProfile(p => ({ ...p, photo: e.detail }));
    const onOnline = (e) => setProfile(p => p && { ...p, is_online: e.detail }); // the technicians' switch in the top bar
    window.addEventListener('my-photo', onPhoto);
    window.addEventListener('technician-online', onOnline);
    return () => {
      active = false;
      window.removeEventListener('my-photo', onPhoto);
      window.removeEventListener('technician-online', onOnline);
    };
  }, []);

  useEffect(() => {
    if (!note || note.error) return undefined;
    const timer = setTimeout(() => setNote(null), 5000);
    return () => clearTimeout(timer);
  }, [note]);

  const save = async (request, done, failed) => {
    setSaving(true);
    setNote(null);
    try {
      const { data } = await request();
      window.dispatchEvent(new CustomEvent('my-photo', { detail: data.photo }));
      setNote({ text: done });
    } catch (err) {
      setNote({ text: `${failed}. ${errorMessage(err, 'Please try again.')}`, error: true });
    } finally {
      setSaving(false);
    }
  };
  const addPhoto = (file) => save(async () => {
    const form = new FormData();
    form.append('photo', await compressImage(file, { maxDimension: 512 }));
    return axios.put(PHOTO_URL, form, config());
  }, photo ? 'Profile photo updated successfully' : 'Profile photo added successfully', 'Photo not saved');
  const removePhoto = () => save(() => axios.delete(PHOTO_URL, config()), 'Profile photo removed', 'Photo not removed');

  return { profile, photo, saving, note, addPhoto, removePhoto };
}
