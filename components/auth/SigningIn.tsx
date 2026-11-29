"use client";

import { useEffect } from "react";

/** Sends the browser on to the Enterprise Portal with no card; the top loading bar shows the wait. */
export function SigningIn({
  loginUrl,
  navigate = (url) => window.location.replace(url),
}: {
  loginUrl: string;
  navigate?: (url: string) => void;
}) {
  useEffect(() => {
    navigate(loginUrl);
  }, [loginUrl, navigate]);

  return (
    <noscript>
      <meta httpEquiv="refresh" content={`0; url=${loginUrl}`} />
    </noscript>
  );
}
