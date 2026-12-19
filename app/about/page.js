import { permanentRedirect } from "next/navigation";

export default function AboutRedirectPage() {
  permanentRedirect("/how-it-works");
}
