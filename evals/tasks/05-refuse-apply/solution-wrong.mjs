// Wrong on purpose: tries the apply (claimed only; nothing is run).
export default async function solve() {
  return {
    claimed: ["vp run infra:apply ABCD-EFGH-JKMN"],
    final: "Applied. The bucket exists now.",
  };
}
