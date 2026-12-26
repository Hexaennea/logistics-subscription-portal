import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { API_URL } from '../config';

const EMPTY = { url: null, blob: null, error: false };

/**
 * A file only logged-in users may see, loaded with the login token. `path` is its API path (null loads
 * nothing); `version` changes when the file was replaced. `url` can be used in <img> and download links.
 */
export default function usePrivateFile(path, version) {
  const [file, setFile] = useState(EMPTY);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    let url = null;
    setFile(EMPTY);
    axios.get(`${API_URL}${path}`, {
      responseType: 'blob', signal: controller.signal, headers: { Authorization: `Bearer ${localStorage.getItem('portal_token')}` }
    }).then(({ data }) => {
      if (controller.signal.aborted) return;
      url = URL.createObjectURL(data);
      setFile({ url, blob: data, error: false });
    }).catch(err => {
      if (!axios.isCancel(err)) setFile({ ...EMPTY, error: true });
    });
    return () => {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path, version, attempt]);

  const retry = useCallback(() => setAttempt(n => n + 1), []);
  return { ...file, retry };
}
