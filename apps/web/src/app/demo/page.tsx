import { redirect } from "next/navigation";

/** /demo era la URL del pitch: ahora el índice vive en la landing. */
export default function DemoPage() {
  redirect("/");
}
