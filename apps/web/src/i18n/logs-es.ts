import type { enLogs } from "./logs-en.ts";

export const esLogs: Record<keyof typeof enLogs, string> = {
  "logs.lead":
    "Lo que el core escribe mientras corre: qué arrancó, qué falló y por qué. Lo más nuevo primero, se actualiza cada pocos segundos.",
  "logs.file": "Archivo",
  "logs.copyPath": "Copiar la ruta",
  "logs.copyCall": "Copiar diagnóstico de la última llamada",
  "logs.noCall": "No hay llamadas recientes.",
  "logs.callCopied": "Diagnóstico copiado.",
  "logs.callFailed": "No se pudo copiar.",
  "logs.pathCopied": "Ruta copiada",
  "logs.level": "Nivel",
  "logs.level.all": "Todos",
  "logs.level.info": "Info",
  "logs.level.warn": "Aviso",
  "logs.level.error": "Error",
  "logs.scope": "Origen",
  "logs.scope.all": "Todos los orígenes",
  "logs.scope.core": "Core",
  "logs.scope.output": "Salida del proceso",
  "logs.search": "Buscar en el registro",
  "logs.none": "Todavía no hay registro",
  "logs.noneHint": "El core escribe este archivo cuando arranca. Si sigue vacío, reiniciá APX.",
  "logs.empty": "El registro está vacío",
  "logs.noMatch": "Ninguna línea coincide",
  "logs.showing": "Mostrando las {n} líneas más nuevas",
  "logs.older": "Ver líneas anteriores",
};
