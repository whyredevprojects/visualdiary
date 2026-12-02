/**
 * Web Push payloads and the push-service allowlist, from the shared
 * @workspace/push package (Sandglass uses them too).
 */

export {
  isAllowedPushEndpoint,
  PUSH_SERVICE_HOST_SUFFIXES,
  PUSH_SERVICE_HOSTS,
  type PushPayload,
} from "@workspace/push/shared";
