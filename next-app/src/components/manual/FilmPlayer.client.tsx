"use client";

import { useState } from "react";
import { Box, useMediaQuery } from "@mui/material";
import type { Film } from "@/lib/films";

/**
 * A film in the manual: standing on a phone, lying on a computer. Nothing of
 * the film is fetched before play; the still stands there until then.
 */
export function FilmPlayer({
  id,
  title,
  film,
}: {
  id: string;
  title: string;
  film: Film;
}) {
  const wide = useMediaQuery("(min-width:900px)");
  // Once started the film keeps its format: turning the phone must not restart it.
  const [started, setStarted] = useState<"staende" | "liggande" | null>(null);
  const format = started ?? (wide ? "liggande" : "staende");
  const file = film[format] ?? film.liggande ?? film.staende;
  if (!file) return null;

  // Sized in CSS, so that the page does not move when the browser's width is known.
  const standing = { aspectRatio: "9 / 16", maxWidth: "18rem" };
  const lying = { aspectRatio: "16 / 9", maxWidth: "100%" };
  return (
    <Box component="figure" id={id} sx={{ m: 0, my: 6 }}>
      <Box
        component="figcaption"
        id={`${id}-rubrik`}
        sx={{ mb: 2, fontWeight: 600 }}
      >
        {title}
      </Box>
      <Box
        component="video"
        key={file.url}
        src={file.url}
        poster={file.poster}
        controls
        playsInline
        preload="none"
        aria-labelledby={`${id}-rubrik`}
        onPlay={() => setStarted(format)}
        sx={{
          display: "block",
          width: "100%",
          ...(film.staende ? standing : lying),
          "@media (min-width:900px)": film.liggande ? lying : standing,
          border: "1px solid var(--sb-line)",
          borderRadius: "6px",
          bgcolor: "paper.2",
        }}
      />
    </Box>
  );
}
