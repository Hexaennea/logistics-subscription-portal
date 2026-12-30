import usePrivateFile from '../hooks/usePrivateFile';

/** A staff member's photo in a circle, or the first letter of their name when they have none. */
export default function StaffAvatar({ user }) {
  const { url } = usePrivateFile(user.photo ? `/auth/users/${user.id}/photo` : null, user.photo);
  return (
    <span className="tech-avatar" aria-hidden="true">
      {user.photo && url ? <img src={url} alt="" /> : (user.name || '?').trim()[0]?.toUpperCase()}
    </span>
  );
}
