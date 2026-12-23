import { logout } from "../../actions";

/** Sign-out at an address that stays the same in every build, for pages opened before an update (#679). */
export async function POST() {
  await logout();
  return new Response(null, { status: 204 });
}
