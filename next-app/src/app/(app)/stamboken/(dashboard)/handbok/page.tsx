import { LinkButton } from "@/components/public/LinkButton";
import { StartLists } from "@/components/manual/StartLists";
import { Masthead } from "@/components/shell/Masthead";
import { HANDBOK_PATH } from "@/lib/constants";
import { guideStart } from "@/lib/manualQuestions";
import styles from "./handbok.module.css";
import { handbokSections } from "./handbok";

export const dynamic = "force-dynamic";

export const metadata = { title: "Handbok" };

/** The handbook for genbanksansvarig, genbankshjälpare and administratör; 404 for everyone else. */
export default async function HandbokPage() {
  const sections = await handbokSections();

  return (
    <>
      <Masthead
        eyebrow="Administrera"
        title="Handbok"
        meta="Inkorgen, rättelser, genetiken och adminpanelen"
      />
      <div className={styles.container}>
        <StartLists
          path={HANDBOK_PATH}
          sections={sections}
          start={guideStart(sections, HANDBOK_PATH)}
          restTitle="Allt annat i handboken"
          label="Sök i handboken"
          example="ändra kullnummer"
          words={["inkorg", "roll", "kullnummer"]}
        />
        <LinkButton
          href={`${HANDBOK_PATH}/hela-handboken`}
          variant="outlined"
          sx={{ mt: 10 }}
        >
          Hela handboken på en sida
        </LinkButton>
      </div>
    </>
  );
}
