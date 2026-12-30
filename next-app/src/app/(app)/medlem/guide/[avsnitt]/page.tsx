import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SectionPage } from "@/components/manual/SectionPage";
import { GUIDE_PATH } from "@/lib/constants";
import { guideStart } from "@/lib/manualQuestions";
import { GUIDE_DIR, GUIDE_IMAGE_URL, guideSections } from "../guide";

type Props = { params: Promise<{ avsnitt: string }> };

async function readSection({ params }: Props) {
  const id = decodeURIComponent((await params).avsnitt);
  const sections = await guideSections();
  return { sections, section: sections.find((s) => s.id === id) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { section } = await readSection(props);
  return section ? { title: `${section.title} – Guide för matrikeln` } : {};
}

export default async function MatrikelGuideSectionPage(props: Props) {
  const { sections, section } = await readSection(props);
  if (!section) notFound();

  return (
    <SectionPage
      path={GUIDE_PATH}
      sections={sections}
      section={section}
      start={guideStart(sections, GUIDE_PATH)}
      backTo="Till guiden"
      moreIn="Fler avsnitt"
      ask="Fråga en kollega eller administratören."
      px="var(--sb-page-pad)"
      imageDir={GUIDE_DIR}
      imageUrl={GUIDE_IMAGE_URL}
    />
  );
}
