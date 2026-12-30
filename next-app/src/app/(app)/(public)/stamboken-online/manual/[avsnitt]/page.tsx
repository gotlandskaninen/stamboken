import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SectionPage } from "@/components/manual/SectionPage";
import { MANUAL_PATH } from "@/lib/constants";
import { getFilms } from "@/lib/films-server";
import { MANUAL_DIR, MANUAL_IMAGE_URL, readManual } from "@/lib/manual-server";
import { manualStart } from "@/lib/manualQuestions";
import { manualSections } from "@/lib/manualSections";

type Props = {
  params: Promise<{ avsnitt: string }>;
  /** The group of questions the reader came from. */
  searchParams: Promise<{ fran?: string }>;
};

async function readSection({ params }: Props) {
  const id = decodeURIComponent((await params).avsnitt);
  const sections = manualSections(await readManual());
  return { sections, section: sections.find((s) => s.id === id) };
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const { section } = await readSection(props);
  return section ? { title: `${section.title} – Manual för Stamboken` } : {};
}

export default async function ManualSectionPage(props: Props) {
  const [{ sections, section }, films] = await Promise.all([
    readSection(props),
    getFilms(),
  ]);
  if (!section) notFound();

  return (
    <SectionPage
      path={MANUAL_PATH}
      sections={sections}
      section={section}
      start={manualStart(sections, films)}
      fran={(await props.searchParams).fran}
      backTo="Alla frågor"
      moreIn="Fler frågor"
      px={{ xs: 6, md: 14 }}
      imageDir={MANUAL_DIR}
      imageUrl={MANUAL_IMAGE_URL}
      films={films}
      stackTables
    />
  );
}
