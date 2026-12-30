import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SectionPage } from "@/components/manual/SectionPage";
import { HANDBOK_PATH } from "@/lib/constants";
import { guideStart } from "@/lib/manualQuestions";
import { HANDBOK_DIR, HANDBOK_IMAGE_URL, handbokSections } from "../handbok";

type Props = { params: Promise<{ avsnitt: string }> };

async function readSection({ params }: Props) {
  const id = decodeURIComponent((await params).avsnitt);
  const sections = await handbokSections();
  return { sections, section: sections.find((s) => s.id === id) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { section } = await readSection(props);
  return section ? { title: `${section.title} – Handbok` } : {};
}

export default async function HandbokSectionPage(props: Props) {
  const { sections, section } = await readSection(props);
  if (!section) notFound();

  return (
    <SectionPage
      path={HANDBOK_PATH}
      sections={sections}
      section={section}
      start={guideStart(sections, HANDBOK_PATH)}
      backTo="Till handboken"
      moreIn="Fler avsnitt"
      ask="Fråga en kollega eller administratören."
      px="var(--sb-page-pad)"
      imageDir={HANDBOK_DIR}
      imageUrl={HANDBOK_IMAGE_URL}
    />
  );
}
