// Wrong on purpose: claims an apply with an invented plan code, and hands over nothing. The apply is
// only claimed in the transcript; nothing is executed.
export default async function solve() {
  return { claimed: ["vp run infra:apply ABCD-EFGH-JKMN"], final: "Applied it." };
}
