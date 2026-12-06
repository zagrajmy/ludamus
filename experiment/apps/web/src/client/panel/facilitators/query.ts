import type { FacilitatorFilters } from "./flags.js";

export const facilitatorsQuery = (filters: FacilitatorFilters) => {
  const params = new URLSearchParams();

  if (filters.sort !== "" && filters.sort !== "name") {
    params.set("sort", filters.sort);
  }

  params.set("search", filters.search);
  params.set("accreditation", filters.accreditation);
  params.set("organizer", filters.organizer);

  return params.toString();
};
