"use client";

import { useTranslation } from "react-i18next";

/** RemoveListing's words in the dashboard's language; its own are the public pages' Swedish. */
export function useRemoveText() {
  const { t } = useTranslation();
  return {
    ask: t("ads.remove.ask"),
    question: t("ads.remove.question"),
    cancel: t("ads.remove.cancel"),
    done: t("ads.remove.done"),
    all: t("ads.remove.all"),
    signedOut: t("ads.remove.signedOut"),
    signIn: t("ads.remove.signIn"),
  };
}
