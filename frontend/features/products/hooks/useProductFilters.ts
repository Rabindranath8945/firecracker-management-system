"use client";

import { useState } from "react";

export function useProductFilters() {
  const [search, setSearch] = useState("");

  const [category, setCategory] = useState("ALL");

  const [stockFilter, setStockFilter] = useState("ALL");

  const [sortBy, setSortBy] = useState("NAME_ASC");

  return {
    search,
    setSearch,

    category,
    setCategory,

    stockFilter,
    setStockFilter,

    sortBy,
    setSortBy,
  };
}
