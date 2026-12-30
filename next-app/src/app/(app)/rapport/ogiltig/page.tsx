import styles from "../../stamboken/(dashboard)/arsrapport/arsrapport.module.css";
import { contactList } from "../contacts";

export const dynamic = "force-dynamic";

export default async function InvalidLinkPage() {
  return (
    <div className={styles.root}>
      <h1 className={styles.title}>Årsrapport</h1>
      <p className={styles.lead}>
        Länken gäller inte längre. Har du fått ett nyare mejl från Stamboken?
        Använd länken i det.
      </p>
      {await contactList()}
    </div>
  );
}
