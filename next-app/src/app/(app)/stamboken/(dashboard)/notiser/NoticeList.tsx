"use client";

import Link from "next/link";
import { useTransition } from "react";
import { formatTime, noticeHref, type Notice } from "@/lib/inkorg";
import { markNoticesRead } from "./actions";
import { useMode } from "@/lib/mode-context";
import styles from "../inskick/inskick.module.css";

export function NoticeList({
  notices,
  unread,
}: {
  notices: Notice[];
  unread: number;
}) {
  const env = useMode();
  const [pending, start] = useTransition();
  return (
    <section className="sb-card">
      <div className={styles.cardBody}>
        {unread > 0 && (
          <div className={styles.actions} style={{ marginBottom: 14 }}>
            <button
              type="button"
              className="sb-btn sb-btn-ghost sb-btn-sm"
              disabled={pending}
              onClick={() =>
                start(() => void markNoticesRead({ all: true }, env))
              }
            >
              Markera alla som lästa
            </button>
          </div>
        )}
        <ul className={styles.list}>
          {notices.map((n) => (
            <li key={n.id}>
              <Link
                href={noticeHref(n)}
                className="sb-link"
                style={{ fontWeight: n.read_at ? 400 : 600 }}
                onClick={() => {
                  if (!n.read_at) void markNoticesRead({ ids: [n.id] }, env);
                }}
              >
                {n.text}
                {n.item_id != null && ` (ärende ${n.item_id})`}
                {n.individual_number != null &&
                  n.kind !== "kopare_adresskontroll" &&
                  ` (${n.individual_number})`}
              </Link>
              {n.lines?.map((line) => (
                <p key={line} className={styles.individuals}>
                  {line}
                </p>
              ))}
              <div className="sb-meta">{formatTime(n.created_at)}</div>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
