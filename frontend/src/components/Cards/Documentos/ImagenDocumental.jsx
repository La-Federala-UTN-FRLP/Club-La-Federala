import { useEffect, useRef, useState } from "react";
import { useAuth } from "../../../app/providers/AuthProvider";
import { getAccessToken } from "../../../lib/auth/token";
import { getFileSignedUrl, signedUrlIsFresh } from "../../../lib/api/archivos";

// El carrusel monta solamente la imagen visible. La miniatura se carga al montar.
export default function ImagenDocumental({ fileId, fallback, ...props }) {
  const { user } = useAuth() ?? {};
  const session = getAccessToken();
  const [source, setSource] = useState(null);
  const [retry, setRetry] = useState(false);
  const request = useRef(null);

  useEffect(() => {
    if (!user || !session || !fileId) return;
    const controller = new AbortController();
    request.current = controller;
    getFileSignedUrl(fileId, { signal: controller.signal }).then(
      (credential) => {
        if (!controller.signal.aborted && session === getAccessToken()) {
          setSource({ credential, controller, fileId, session, user });
        }
      },
      () => {
        if (!controller.signal.aborted) setSource(null);
      },
    );
    return () => controller.abort();
  }, [fileId, retry, session, user]);

  const credential = user && source?.controller === request.current && !request.current?.signal.aborted
    && source?.session === session && source?.user === user && source?.fileId === fileId ? source.credential : null;

  function handleError() {
    if (!credential) return;
    setSource(null);
    if (!retry && !signedUrlIsFresh(credential)) setRetry(true);
  }

  return <img {...props} src={credential?.url || fallback} referrerPolicy="no-referrer" onError={handleError} />;
}
