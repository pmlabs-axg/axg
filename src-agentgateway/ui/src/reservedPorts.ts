import type { GatewayConfig } from "./types";

// 以下端口段为智能体注册自动占用，不允许在界面上手工维护
export const RESERVED_PORT_RANGES = [
  { min: 3001, max: 4000 },
  { min: 13000, max: 33001 },
];

export const RESERVED_PORT_LABEL = RESERVED_PORT_RANGES.map(
  ({ min, max }) => `${min}-${max}`,
).join("、");

export function isReservedPort(port: number | string | null | undefined) {
  if (port === null || port === undefined || port === "") return false;
  const value = Number(port);
  if (!Number.isFinite(value)) return false;
  return RESERVED_PORT_RANGES.some(
    ({ min, max }) => value >= min && value <= max,
  );
}

/**
 * 判断路由挂载的网关是否落在保留端口段。
 * 引用形如 `port-3001` 或 `port-3001/listen_3001`。
 */
export function isReservedGatewayRef(
  gatewayRef: string | null | undefined,
  gateways: GatewayConfig["gateways"] | null | undefined,
) {
  if (!gatewayRef) return false;
  const gatewayName = gatewayRef.split("/")[0];
  return isReservedPort(gateways?.[gatewayName]?.port);
}
