import { PaystackReturnClient } from "./PaystackReturnClient";

type PaystackReturnSearchParams = {
  reference?: string | string[];
  trxref?: string | string[];
  payment_ref?: string | string[];
  studentId?: string | string[];
};

export default async function PaystackReturnPage({
  searchParams,
}: {
  searchParams?: Promise<PaystackReturnSearchParams>;
}) {
  const { reference, trxref, payment_ref, studentId } = (await searchParams) ?? {};
  const aliases = [reference, trxref, payment_ref];
  const distinct = new Set(aliases.flatMap(alias => typeof alias === "string" && alias.trim() ? [alias.trim()] : []));
  const ambiguous = aliases.some(Array.isArray) || distinct.size > 1;
  return <PaystackReturnClient reference={ambiguous ? "" : ([...distinct][0] ?? "")}
    studentId={typeof studentId === "string" && /^[a-z0-9]{1,64}$/.test(studentId) ? studentId : undefined} />;
}
