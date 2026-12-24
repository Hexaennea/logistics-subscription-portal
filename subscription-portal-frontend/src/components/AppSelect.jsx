import ReactSelect from 'react-select';

// Touch devices (phones / tablets): a searchable react-select focuses its text input when
// opened, which pops up the on-screen keyboard and hides the option list. There the dropdown
// is made non-searchable so it opens like a normal picker. Desktop keeps type-to-search.
const isTouchDevice = typeof window !== 'undefined'
  && typeof window.matchMedia === 'function'
  && window.matchMedia('(pointer: coarse)').matches;

export default function Select(props) {
  return <ReactSelect {...props} isSearchable={isTouchDevice ? false : props.isSearchable} />;
}
