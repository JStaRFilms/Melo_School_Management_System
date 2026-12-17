# Platform pricing and packaging strategy

## Standard software pricing

Melo costs **₦2,000 per active student per term**, or **₦5,000 per active student per year** when paid upfront. If a school needs setup work and there is a charge, quote it separately. There is no mandatory setup fee.

Volume bands, minimums, and discounts are configured in the pricing catalog or the school's contract. Existing schools keep their agreed rates. The ₦2,000 termly default applies when a school has no explicit commercial routing configuration. The historical F7 Core/Basic catalog rate is not the current default.

AI, OCR, and storage top-ups are billed separately. Website arrangements are independent of software pricing. A school can keep its own website or arrange website services separately without changing its software agreement.

## School fees and collection modes

School tuition belongs to the school. It is separate from the software fee the school owes Melo, even when both amounts are collected in one checkout.

- **[Mode B: Managed Collections](../features/MeloSplitBillingAndReceivables.md)** is the default for new schools. Once online payments are enabled, payments run through Melo's Paystack account and Paystack routes the school's share to its verified subaccount. On a full tuition payment, any unpaid software fee for the student is added on top of tuition. On an eligible part payment, a proportional share of that unpaid fee comes out of the amount paid, and the rest goes toward the tuition balance. Software fees not covered by online payments stay on the school's Melo statement.
- **[Mode A: School Direct](../features/PerSchoolPaystackMerchantRouting.md)** lets the school collect fees manually or through its own Paystack account and pay Melo separately. Melo adds no transaction fee in this mode. Paystack's processing fees still apply to Paystack payments. Earlier F7 material that treated School Direct as the default does not describe current onboarding. Existing schools with their own Paystack setup stay on School Direct unless explicitly switched.

## When the convenience fee applies

The standard Melo convenience fee is **1%, capped at ₦500**. It applies only to Managed Collections transactions where no unpaid Melo software fee is being collected: non-tuition payments, admissions payments, and tuition payments after the student's software fee for that term or year has already been settled. It never applies to a tuition payment that collects the unpaid software fee and is not a blanket cut of tuition. Paystack processing is separate.
