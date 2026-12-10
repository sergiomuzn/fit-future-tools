import { test } from "node:test";
import { strictEqual } from "node:assert";
import { bonoHistoryIsTrial } from "./bono-history-trial";

const bono = { bono_catalogo_id: null, client_id: "cecilia", fecha_inicio: "2026-11-19", servicio_slug: "personal", tipo: "individual" };
const trial = { client_id: "cecilia", fecha: "2026-11-19", servicio_slug: "personal", tipo: "prueba", estado: "realizada" };

test("la prueba histórica de Cecilia se identifica aunque ya tenga un bono contratado", () => {
  strictEqual(bonoHistoryIsTrial(bono, undefined, [trial]), true);
  strictEqual(bonoHistoryIsTrial({ ...bono, bono_catalogo_id: "contratado" }, "individual", [trial]), false);
});
test("reconoce bonos de catálogo de prueba sin depender de la situación actual del cliente", () => {
  strictEqual(bonoHistoryIsTrial({ ...bono, bono_catalogo_id: "prueba" }, "prueba", []), true);
});
test("no etiqueta como prueba cualquier bono sin catálogo", () => {
  strictEqual(bonoHistoryIsTrial(bono, undefined, []), false);
  strictEqual(bonoHistoryIsTrial(bono, undefined, [{ ...trial, tipo: null }]), false);
});
test("no confunde otras fechas, servicios o clientes", () => {
  for (const session of [{ ...trial, fecha: "2026-11-20" }, { ...trial, servicio_slug: "grupos" }, { ...trial, client_id: "otra" }]) {
    strictEqual(bonoHistoryIsTrial(bono, undefined, [session]), false);
  }
});