import { useQuery } from '@tanstack/react-query';
import { getFacets } from '../../api/search';

/** Narrows a list to one category. Categories come from the rules table in Baserow; hidden while there are none. */
export function CategoryFilter({ value, onChange }: { value: string; onChange: (category: string) => void }) {
  const facets = useQuery({ queryKey: ['facets'], queryFn: getFacets });
  const list = facets.data?.categories ?? [];
  if (list.length === 0 && !value) return null;
  return (
    <label>
      Category
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Any</option>
        {value && !list.some((c) => c.category === value) && <option value={value}>{value} (0)</option>}
        {list.map((c) => (
          <option key={c.category} value={c.category}>
            {c.category} ({c.count.toLocaleString()})
          </option>
        ))}
      </select>
    </label>
  );
}
