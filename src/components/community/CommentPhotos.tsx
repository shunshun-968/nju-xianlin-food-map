import { useEffect, useId, useRef, useState } from 'react';
import { UiIcon } from '../UiIcon';

const accepted = ['image/jpeg', 'image/png', 'image/webp'];
const photoLimit = 8 * 1024 * 1024;

function Preview({ file }: { file: File }) {
  const [url, setUrl] = useState('');
  useEffect(() => {
    const image = URL.createObjectURL(file);
    setUrl(image);
    return () => URL.revokeObjectURL(image);
  }, [file]);
  return url && <img src={url} alt={file.name} />;
}

export function CommentPhotos({
  files,
  disabled,
  mobile,
  onChange,
}: {
  files: File[];
  disabled: boolean;
  mobile: boolean;
  onChange: (files: File[]) => void;
}) {
  const [error, setError] = useState('');
  const [dragging, setDragging] = useState(false);
  const [showSources, setShowSources] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const sources = useRef<HTMLDivElement>(null);
  const sourceButton = useRef<HTMLButtonElement>(null);
  const photoFormats = useId();
  const sourceOptions = useId();

  useEffect(() => {
    if (!showSources) return;
    const closeOutside = (event: PointerEvent) => {
      if (event.target instanceof Node && !sources.current?.contains(event.target))
        setShowSources(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    return () => document.removeEventListener('pointerdown', closeOutside);
  }, [showSources]);

  function add(list: FileList | null) {
    if (disabled || !list?.length) return;
    const selected = Array.from(list);
    const next = [...files, ...selected];
    if (selected.some((file) => !file.size || !accepted.includes(file.type))) {
      setError('请选择 JPEG、PNG 或 WebP 照片。');
    } else if (next.length > 4) {
      setError('一条评论最多添加 4 张照片。');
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
      {mobile ? (
        <div
          className="comment-photo-sources"
          ref={sources}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || !showSources) return;
            event.preventDefault();
            setShowSources(false);
            sourceButton.current?.focus();
          }}
        >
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
            ref={sourceButton}
            type="button"
            className="comment-photo-trigger"
            aria-label="添加照片"
            aria-expanded={showSources}
            aria-controls={sourceOptions}
            disabled={disabled}
            onClick={() => setShowSources(!showSources)}
          >
            <UiIcon name="plus" size={23} />
            <span className="comment-photo-label">添加照片</span>
          </button>
          <div className="photo-source-options" id={sourceOptions} hidden={!showSources}>
            <button
              type="button"
              onClick={() => {
                setShowSources(false);
                input.current?.click();
              }}
            >
              <UiIcon name="image" size={19} /> 从相册选取
            </button>
            <button
              type="button"
              onClick={() => {
                setShowSources(false);
                camera.current?.click();
              }}
            >
              <UiIcon name="camera" size={19} /> 拍照
            </button>
          </div>
        </div>
      ) : (
        <details className="comment-photo-disclosure">
          <summary>
            <UiIcon name="image" size={17} />
            添加照片{files.length ? `（${files.length}）` : ''}
            <UiIcon className="comment-photo-chevron" name="chevron-right" size={14} />
          </summary>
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
              disabled={disabled}
              onClick={() => input.current?.click()}
            >
              <span className="comment-drop-icon">
                <UiIcon name="upload" size={21} />
              </span>
              <strong>
                选择图片<span className="comment-drop-hint">，或拖放到这里</span>
              </strong>
              <span className="comment-drop-formats" id={photoFormats}>
                JPG、JPEG、PNG、WebP · 合计最多 8 MB
              </span>
            </button>
          </div>
        </details>
      )}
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
                <UiIcon name="close" size={16} />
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
