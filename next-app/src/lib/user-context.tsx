"use client";
import { createContext, useContext } from "react";
import type { Mode } from "@/lib/mode";

// Matches User.frontend_data() from database.py:1099-1118
export interface UserContext {
  id: number;
  email: string;
  fullname: string | null;
  username: string | null;
  validated: boolean;
  is_admin: boolean;
  is_manager: number[] | null; // genebank IDs the user manages, or null
  is_owner: string[] | null; // herd number STRINGS (e.g. "G1274"), not IDs — or null
  inactive_herds?: string[]; // the herds in is_owner that are inactive
  is_matrikel_admin: boolean; // full matrikel CRUD, no studbook rights (member-v2)
  profile_picture: string | null;
  google_picture: string | null;
  google_name: string | null;
  google_email: string | null;
  use_google_picture: boolean;
  v2_prod_access: boolean;
  name_on_check_page?: boolean | null; // set by the dashboard layout from production (stamboken #6); null = not chosen
  /** Set by the layouts while the public ads are on (#60): the host's database, where the ads are. */
  listings?: Mode;
  /** Where the association mails the account: its person's address in the matrikel. null: `email`, the account's own. */
  register_email?: string | null;
  /** Min profil takes a new address from the account's person: not without a person, nor for a friexemplar. */
  can_change_email?: boolean;
}

const UserCtx = createContext<UserContext | null>(null);

export function UserProvider({
  user,
  children,
}: {
  user: UserContext;
  children: React.ReactNode;
}) {
  return <UserCtx.Provider value={user}>{children}</UserCtx.Provider>;
}

export function useUser() {
  const ctx = useContext(UserCtx);
  if (!ctx) throw new Error("useUser must be used within UserProvider");
  return ctx;
}

/** The signed-in user, or null outside a UserProvider (shared components rendered without a session). */
export function useOptionalUser() {
  return useContext(UserCtx);
}
