"use client";

import React from "react";

// Where the browser's own calls go on the link pages: "/api-test" on the testmiljö's host, whose "/api" is
// production's. The layout decides it from the host, as fetchApi's byHost does on the server.
export const LinkApiBase = React.createContext("/api");
