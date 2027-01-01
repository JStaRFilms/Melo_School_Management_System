import { httpRouter } from "convex/server";
import { authComponent, createAuth } from "./betterAuth";
import { handlePaymentWebhook } from "./functions/billingWebhooks";
import {
  knowledgeMaterialUploadOptions,
  uploadKnowledgeMaterial,
} from "./functions/academic/lessonKnowledgeUploadHttp";
import {
  admissionsDocumentUploadOptions,
  uploadAdmissionsDocument,
} from "./functions/admissions/uploadHttp";
import { streamAdmissionsDocument } from "./functions/admissions/accessHttp";
import { handleAgentCoverHttp } from "./functions/agentCoverHttp";
import { handleAgentMcpHttp } from "./functions/agentMcpHttp";
import { uploadWebsiteAsset, streamWebsiteAsset } from "./functions/sites/assets";

const http = httpRouter();

authComponent.registerRoutes(http, createAuth);
http.route({
  path: "/webhooks/payment",
  method: "POST",
  handler: handlePaymentWebhook,
});
http.route({ pathPrefix: "/webhooks/payment/", method: "POST", handler: handlePaymentWebhook });
http.route({
  path: "/academic/knowledge-material-upload",
  method: "OPTIONS",
  handler: knowledgeMaterialUploadOptions,
});
http.route({
  path: "/academic/knowledge-material-upload",
  method: "POST",
  handler: uploadKnowledgeMaterial,
});
http.route({
  path: "/admissions/document-upload",
  method: "OPTIONS",
  handler: admissionsDocumentUploadOptions,
});
http.route({
  path: "/admissions/document-upload",
  method: "POST",
  handler: uploadAdmissionsDocument,
});
http.route({
  path: "/admissions/document-access",
  method: "POST",
  handler: streamAdmissionsDocument,
});

http.route({ path: "/sites/asset-upload", method: "POST", handler: uploadWebsiteAsset });
http.route({ path: "/sites/asset-bytes", method: "POST", handler: streamWebsiteAsset });

http.route({ path: "/api/v2/agent/class-cover", method: "POST", handler: handleAgentCoverHttp });
for (const method of ["POST", "GET", "DELETE"] as const)
  http.route({ path: "/api/v2/mcp", method, handler: handleAgentMcpHttp });

export default http;
