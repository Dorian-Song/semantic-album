import { useState } from 'react';
import { Link } from 'react-router';
import { thumbnailUrl } from '../../api/photos';
import type { Album } from '../../api/types';
import { Icon } from '../common/Icon';
import { Menu } from '../common/Menu';
import { DeleteAlbumDialog, RenameAlbumDialog } from '../dialogs/AlbumDialogs';

export function AlbumCard({ album }: { album: Album }) {
  const [dialog, setDialog] = useState<'rename' | 'delete' | null>(null);
  return (
    <li className="album-card">
      <Link to={`/albums/${album.id}`} className="album-cover">
        {album.coverPhotoId ? (
          <img src={thumbnailUrl(album.coverPhotoId)} alt="" loading="lazy" />
        ) : (
          <span className="cover-empty">
            <Icon name="image" size={30} />
          </span>
        )}
        <span className="album-meta">
          <span className="album-name">{album.name}</span>
          <span className="album-count-label">
            {album.photoCount.toLocaleString()} photo{album.photoCount === 1 ? '' : 's'}
          </span>
        </span>
      </Link>
      <div className="album-menu">
        <Menu label={`Actions for ${album.name}`} summary={<Icon name="more" />}>
          <button type="button" onClick={() => setDialog('rename')}>
            <Icon name="pencil" size={16} /> Rename
          </button>
          <button type="button" className="danger" onClick={() => setDialog('delete')}>
            <Icon name="trash" size={16} /> Delete
          </button>
        </Menu>
      </div>
      {dialog === 'rename' && <RenameAlbumDialog album={album} onClose={() => setDialog(null)} />}
      {dialog === 'delete' && <DeleteAlbumDialog album={album} onClose={() => setDialog(null)} />}
    </li>
  );
}

export function AlbumGrid({ albums }: { albums: Album[] }) {
  return (
    <ul className="album-grid">
      {albums.map((a) => (
        <AlbumCard key={a.id} album={a} />
      ))}
    </ul>
  );
}
