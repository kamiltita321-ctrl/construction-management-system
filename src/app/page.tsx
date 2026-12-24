import { getSession } from "@/lib/session";
import { getLandingPathForUser } from "@/lib/auth-server";
import { redirect } from "next/navigation";

export default async function HomePage() {
  const session = await getSession();

  if (session) {
    const landing = await getLandingPathForUser(session.userId, session.role);
    redirect(landing);
  } else {
    redirect("/login");
  }
}
