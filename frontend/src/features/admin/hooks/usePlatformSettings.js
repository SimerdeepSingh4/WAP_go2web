import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import api from "@/api/client";

const queryKey = ["platformSettings"];

export function usePlatformSettings() {
  return useQuery({
    queryKey,
    queryFn: async ({ signal }) => (await api.get("/settings/platform", { signal })).data,
  });
}

export function useUpdatePlatformSettings(options = {}) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (changes) => {
      const { data } = await api.patch("/settings/platform", changes);
      options.verifySaved?.(data, changes);
      return data;
    },
    onSuccess: (data) => {
      client.setQueryData(queryKey, (previous) => ({ ...previous, ...data }));
      client.invalidateQueries({ queryKey });
      client.invalidateQueries({ queryKey: ["creditRates"] });
      options.onSuccess?.(data);
    },
    onError: options.onError,
  });
}
