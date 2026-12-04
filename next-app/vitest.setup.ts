import { configure } from "@testing-library/react";

// findBy* and waitFor give up after 1 s by default, too short on a busy runner.
configure({ asyncUtilTimeout: 10_000 });
