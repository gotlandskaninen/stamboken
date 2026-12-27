"use client";

import React from "react";

// The uploaded photo, from the member's own copy: its object URL is freed when the photo is replaced or the form
// goes (made in the effect, so StrictMode's second run makes a new one). A PDF, or an image the browser cannot
// show (HEIC), is named instead.
export function PhotoThumb({
  file,
  alt = "Fotot av intyget",
}: {
  file: File;
  alt?: string;
}) {
  const img = React.useRef<HTMLImageElement>(null);
  const [broken, setBroken] = React.useState<File | null>(null);
  const shown = file.type.startsWith("image/") && broken !== file;
  React.useEffect(() => {
    if (!shown || !img.current) return;
    const url = URL.createObjectURL(file);
    img.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [file, shown]);
  return shown ? (
    // eslint-disable-next-line @next/next/no-img-element -- a local blob, not an optimisable image
    <img
      ref={img}
      alt={alt}
      data-tyck-till="dolj" // a certificate or a bevis names people
      onError={() => setBroken(file)}
      style={{
        display: "block",
        // a flex or grid parent must not stretch it: the certificate is read off this picture
        alignSelf: "flex-start",
        justifySelf: "start",
        maxWidth: "100%",
        maxHeight: 200,
        border: "1px solid var(--sb-ink-3)",
        borderRadius: 6,
      }}
    />
  ) : (
    <p style={{ margin: 0 }} data-tyck-till="dolj">
      {file.name}
    </p>
  );
}
