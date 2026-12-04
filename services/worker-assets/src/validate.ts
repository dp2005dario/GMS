/** Validación con el validador oficial de Khronos (gltf-validator). */

import { validateBytes } from "gltf-validator";

export interface Validation {
  errors: number;
  warnings: number;
  infos: number;
  /** Los primeros avisos y errores, para enseñarlos en la ficha. */
  messages: { severity: "error" | "warning"; code: string; message: string; pointer?: string }[];
}

const SEVERITY = ["error", "warning"] as const;

export async function validate(glb: Uint8Array): Promise<Validation> {
  const report = await validateBytes(glb, {
    maxIssues: 200,
    // Un GLB lleva todo dentro; si pide algo de fuera, no existe.
    externalResourceFunction: (uri) => Promise.reject(new Error(`recurso externo: ${uri}`)),
  });
  const { issues } = report;
  return {
    errors: issues.numErrors,
    warnings: issues.numWarnings,
    infos: issues.numInfos,
    messages: issues.messages
      .filter((m) => m.severity <= 1)
      .slice(0, 10)
      .map((m) => ({ severity: SEVERITY[m.severity], code: m.code, message: m.message, pointer: m.pointer })),
  };
}
