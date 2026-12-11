import { useEffect, useId, useRef, useState } from 'react';
import { UiIcon } from '../UiIcon';

const accepted = ['image/jpeg', 'image/png', 'image/webp'];
const photoLimit = 8 * 1024 * 1024;
const maxPhotoCount = 4;

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const image = URL.createObjectURL(file);
    setUrl(image);
    return () => URL.revokeObjectURL(image);
  }, [file]);
  return url ? <img src={url} alt={file.name} /> : null;
}

export function CommentPhotos({
  files,
  disabled,
  mobile,
  pickerOpen = true,
  onChange,
}: {
  files: File[];
  disabled: boolean;
  mobile: boolean;
  pickerOpen?: boolean;
  onChange: (files: File[]) => void;
}) {
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const photoFormats = useId();

  function add(list: FileList | null) {
    if (disabled || !list?.length) return;
    const selected = Array.from(list);
    const next = [...files, ...selected];
    if (selected.some((file) => !file.size || !accepted.includes(file.type))) {
      setError('请选择 JPEG、PNG 或 WebP 照片。');
    } else if (next.length > maxPhotoCount) {
      setError(`一条评论最多添加 ${maxPhotoCount} 张照片。`);
    } else if (next.reduce((total, file) => total + file.size, 0) > photoLimit) {
      setError('照片合计不能超过 8 MB。');
    } else {
      setError('');
      onChange(next);
    }
  }

  return (
    <div className="comment-photo-picker">
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept={accepted.join(',')}
        onChange={(event) => {
          add(event.currentTarget.files);
          event.currentTarget.value = '';
        }}
      />
      {pickerOpen &&
        (mobile ? (
          <div className="comment-photo-mobile-actions">
            <input
              ref={camera}
              type="file"
              hidden
              accept="image/*"
              capture="environment"
              onChange={(event) => {
                add(event.currentTarget.files);
                event.currentTarget.value = '';
              }}
            />
            <button
              type="button"
              className="comment-photo-action-btn"
              disabled={disabled || files.length >= maxPhotoCount}
              onClick={() => input.current?.click()}
            >
              <UiIcon name="image" size={16} /> 从相册选取
            </button>
            <button
              type="button"
              className="comment-photo-action-btn"
              disabled={disabled || files.length >= maxPhotoCount}
              onClick={() => camera.current?.click()}
            >
              <UiIcon name="camera" size={16} /> 拍照
            </button>
          </div>
        ) : (
          <div
            className="comment-dropzone"
            data-dragging={dragging}
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = disabled ? 'none' : 'copy';
              if (!disabled) setDragging(true);
            }}
            onDragLeave={(event) => {
              if (
                !(event.relatedTarget instanceof Node) ||
                !event.currentTarget.contains(event.relatedTarget)
              )
                setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              add(event.dataTransfer.files);
            }}
          >
            <button
              type="button"
              className="comment-drop-button"
              aria-label="选择图片"
              aria-describedby={photoFormats}
              disabled={disabled || files.length >= maxPhotoCount}
              onClick={() => input.current?.click()}
            >
              <span className="comment-drop-icon">
                <UiIcon name="upload" size={21} />
              </span>
              <strong>
                选择图片<span className="comment-drop-hint">，或拖放到这里</span>
              </strong>
              <span className="comment-drop-formats" id={photoFormats}>
                JPG、JPEG、PNG、WebP · 最多 {maxPhotoCount} 张，合计不超过 8 MB
              </span>
            </button>
          </div>
        ))}
      {!!files.length && (
        <ul className="comment-photo-previews" aria-label="待发表照片">
          {files.map((file, index) => (
            <li key={`${file.name}:${file.lastModified}:${index}`}>
              <Preview file={file} />
              <button
                type="button"
                disabled={disabled}
                aria-label={`移除第 ${index + 1} 张照片`}
                onClick={() => {
                  setError('');
                  onChange(files.filter((_, position) => position !== index));
                }}
              >
                <UiIcon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="community-error">
          {error}
        </p>
      )}
    </div>
  );
}
