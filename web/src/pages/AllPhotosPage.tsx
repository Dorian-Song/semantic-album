import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { listPhotos } from '../api/photos';
import { useShellDialogs } from '../app/shell-context';
import { CategoryFilter } from '../components/common/CategoryFilter';
import { EmptyState, ErrorState, Loading } from '../components/common/states';
import { ExportDialog } from '../components/dialogs/ExportDialog';
import { AddToAlbumDialog, DeletePhotoDialog } from '../components/dialogs/PhotoDialogs';
import { PhotoGrid } from '../components/photos/PhotoGrid';
import { SelectionBar } from '../components/photos/SelectionBar';
import { setSearchContext } from '../hooks/searchContext';
import { usePhotoPages } from '../hooks/usePhotoPages';
import { useSelection } from '../hooks/useSelection';

export function AllPhotosPage() {
  const open = useShellDialogs();
  const [params, setParams] = useSearchParams();
  const category = params.get('category') ?? '';
  const pages = usePhotoPages(['photos', 'all', category], (offset, limit) => listPhotos(offset, limit, 'date', category));
  const { selected, toggle, clear, setAll } = useSelection();
  const [dialog, setDialog] = useState<'add' | 'delete' | 'export' | null>(null);
  const ids = [...selected];

  // The photo page steps through all photos by default; from a filtered list it should stay within the filter.
  const { photos } = pages;
  useEffect(() => {
    if (category && photos.length) setSearchContext({ href: `/photos?category=${encodeURIComponent(category)}`, items: photos });
  }, [category, photos]);

  return (
    <>
      <title>All Photos · Semantic Album</title>
      <header className="page-title">
        <h1 className="display-title">All Photos</h1>
        <p className="muted">{pages.total > 0 ? `${pages.total.toLocaleString()} photos, newest first` : 'Everything in your library.'}</p>
      </header>
      <div className="filters filters-above-grid">
        <CategoryFilter
          value={category}
          onChange={(c) => {
            clear();
            setParams(c ? { category: c } : {}, { replace: true });
          }}
        />
      </div>
      <SelectionBar count={selected.size} onClear={clear} onSelectAll={() => setAll(pages.photos.map((p) => p.id))}>
        <button type="button" className="btn btn-small" onClick={() => setDialog('add')}>
          Add to album
        </button>
        <button type="button" className="btn btn-small" onClick={() => setDialog('export')}>
          Export
        </button>
        <button type="button" className="btn btn-small btn-danger" onClick={() => setDialog('delete')}>
          Delete from library
        </button>
      </SelectionBar>
      {pages.isPending && <Loading />}
      {pages.isError && <ErrorState error={pages.error} onRetry={() => void pages.refetch()} />}
      {pages.data && pages.total === 0 && category && <EmptyState title={`No photos in “${category}”`} />}
      {pages.data && pages.total === 0 && !category && (
        <EmptyState title="Your library is empty">
          <button type="button" className="btn btn-primary" onClick={() => open('import-photos')}>
            Import Photos
          </button>
        </EmptyState>
      )}
      <PhotoGrid photos={pages.photos} hrefFor={(id) => `/photos/${id}${category ? '?from=search' : ''}`} selected={selected} onToggle={toggle} />
      {pages.hasNextPage && (
        <button type="button" className="btn load-more" disabled={pages.isFetchingNextPage} onClick={() => void pages.fetchNextPage()}>
          {pages.isFetchingNextPage ? 'Loading…' : 'Load more'}
        </button>
      )}
      {dialog === 'add' && <AddToAlbumDialog photoIds={ids} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeletePhotoDialog photoIds={ids} onClose={() => setDialog(null)} onDone={clear} />}
      {dialog === 'export' && <ExportDialog scope={{ assetIds: ids }} label={`${ids.length} photo${ids.length === 1 ? '' : 's'}`} onClose={() => setDialog(null)} />}
    </>
  );
}
