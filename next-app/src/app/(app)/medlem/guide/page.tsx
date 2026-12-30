import { LinkButton } from "@/components/public/LinkButton";
import { StartLists } from "@/components/manual/StartLists";
import { Masthead } from "@/components/shell/Masthead";
import { GUIDE_PATH } from "@/lib/constants";
import { guideStart } from "@/lib/manualQuestions";
import styles from "../medlem.module.css";
import { guideSections } from "./guide";

export const dynamic = "force-dynamic";

export const metadata = { title: "Guide för matrikeln" };

/** The guide for those who keep the member register; 404 for everyone else. */
export default async function MatrikelGuidePage() {
  const sections = await guideSections();

  return (
    <>
      <Masthead
        eyebrow="Matrikel"
        title="Guide för matrikeln"
        meta="Ansökningar, medlemskap, adresser, avgifter och export"
      />
      <div className={styles.container}>
        <StartLists
          path={GUIDE_PATH}
          sections={sections}
          start={guideStart(sections, GUIDE_PATH)}
          restTitle="Allt annat i guiden"
          label="Sök i guiden"
          example="betalat avgiften"
          words={["adress", "avgift", "avsluta"]}
        />
        <LinkButton
          href={`${GUIDE_PATH}/hela-guiden`}
          variant="outlined"
          sx={{ mt: 10 }}
        >
          Hela guiden på en sida
        </LinkButton>
      </div>
    </>
  );
}
