"use client";

import * as React from "react";
import { WHATSAPP_NUMBER } from "@/lib/whatsapp";

let cachedWhatsappNumber: string | null = null;
let inflightPromise: Promise<string> | null = null;

function normalizeWaNumber(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return WHATSAPP_NUMBER;
  return digits.length === 10 ? `91${digits}` : digits;
}

export function useStoreWhatsAppNumber(): string {
  const [waNumber, setWaNumber] = React.useState<string>(cachedWhatsappNumber || WHATSAPP_NUMBER);

  React.useEffect(() => {
    if (cachedWhatsappNumber) {
      setWaNumber(cachedWhatsappNumber);
      return;
    }
    if (!inflightPromise) {
      inflightPromise = fetch("/api/settings/public")
        .then((res) => (res.ok ? res.json() : null))
        .then((data) => {
          const num = data?.general?.whatsapp_number
            ? normalizeWaNumber(String(data.general.whatsapp_number))
            : WHATSAPP_NUMBER;
          cachedWhatsappNumber = num;
          return num;
        })
        .catch(() => WHATSAPP_NUMBER);
    }
    inflightPromise.then((num) => setWaNumber(num));
  }, []);

  return waNumber;
}
