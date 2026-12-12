import { PaystackReturnClient } from "./PaystackReturnClient";
import { extractPaystackReference } from "@school/shared/paystackReturn";

type PaystackReturnSearchParams = {
  reference?: string | string[];
  trxref?: string | string[];
  payment_ref?: string | string[];
};

export default async function PaystackReturnPage({
  searchParams,
}: {
  searchParams?: Promise<PaystackReturnSearchParams>;
}) {
  const { reference: rawReference, trxref, payment_ref } = (await searchParams) ?? {};
  const reference = Array.isArray(rawReference) || Array.isArray(trxref) || Array.isArray(payment_ref)
    ? "" : extractPaystackReference({ reference: rawReference, trxref, payment_ref });
  return <PaystackReturnClient reference={reference} />;
}
