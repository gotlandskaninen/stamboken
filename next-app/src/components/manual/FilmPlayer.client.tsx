"use client";

import { useEffect, useState } from "react";
import { Box } from "@mui/material";
import type { Film } from "@/lib/films";

/**
 * A film in the manual: standing on a phone, lying on a computer. The format is
 * chosen once, in the browser: a film someone started is never swapped, and a
 * computer never fetches the standing still. Nothing of the film is fetched
 * before play.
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
  const [format, setFormat] = useState<"staende" | "liggande">();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- the server does not know the width
    setFormat(
      window.matchMedia("(min-width:900px)").matches ? "liggande" : "staende",
    );
  }, []);
  const file = format && (film[format] ?? film.liggande ?? film.staende);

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
        src={file?.url}
        poster={file?.poster}
        controls
        playsInline
        preload="none"
        aria-labelledby={`${id}-rubrik`}
        sx={{
          display: "block",
          width: "100%",
          // Once a file is chosen the box keeps its shape, also when the phone is turned.
          ...(file
            ? file === film.liggande
              ? lying
              : standing
            : {
                ...(film.staende ? standing : lying),
                "@media (min-width:900px)": film.liggande ? lying : standing,
              }),
          border: "1px solid var(--sb-line)",
          borderRadius: "6px",
          bgcolor: "paper.2",
        }}
      />
    </Box>
  );
}
