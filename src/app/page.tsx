import { redirect } from "next/navigation";

/** "/" has no content of its own; proxy.ts sends signed-out visitors to /login first. */
export default function Home() {
  redirect("/dashboard");
}
