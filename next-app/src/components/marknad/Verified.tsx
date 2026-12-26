import styles from "./marknad.module.css";

export function Verified() {
  return (
    <span className={styles.verified}>
      <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
        <path
          fill="currentColor"
          d="M12 1l3 2.3 3.7-.2.9 3.6 3 2.2L21.2 12l1.4 3.1-3 2.2-.9 3.6-3.7-.2L12 23l-3-2.3-3.7.2-.9-3.6-3-2.2L2.8 12 1.4 8.9l3-2.2.9-3.6 3.7.2z"
        />
        <path
          d="M7.5 12.3l3 3 6-6.5"
          fill="none"
          stroke="#fff"
          strokeWidth="2.2"
        />
      </svg>
      Verifierad av Föreningen Gotlandskaninen
    </span>
  );
}
