import { useParams } from "react-router";

/** Route params that the route definition guarantees to be present. */
export function useRequiredParams<K extends string>(...names: K[]): Record<K, string> {
  const params = useParams();
  const result = {} as Record<K, string>;
  for (const name of names) {
    const value = params[name];
    if (!value) throw new Error(`Missing route param: ${name}`);
    result[name] = value;
  }
  return result;
}
