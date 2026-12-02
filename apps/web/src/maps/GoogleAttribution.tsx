/**
 * Google Maps attribution for Places content shown without a Google map (lists, details, booking cards). Google's
 * Places policies require the Google Maps attribution next to that content and that it is clearly separated from
 * RentMate's own content. This is the text form ("Google Maps", unmodified, not translated). Replace it with the
 * official logo asset from Google's attribution guidelines before launch if the design has room for it.
 */
export function GoogleAttribution({ prefix }: { prefix?: string }) {
  return (
    <p className="gmp-attribution-row">
      {prefix ? <span className="muted small">{prefix} </span> : null}
      <span className="gmp-attribution" translate="no" lang="en">
        Google Maps
      </span>
    </p>
  );
}

/** Links from Google content (photo authors) are opened only when they are plain https links. */
export function safeExternalUrl(uri: string | null | undefined): string | null {
  if (!uri) return null;
  try {
    const u = new URL(uri);
    return u.protocol === "https:" ? u.toString() : null;
  } catch {
    return null;
  }
}
