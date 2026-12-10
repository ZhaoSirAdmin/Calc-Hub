use serde::Serialize;

#[derive(Debug, thiserror::Error)]
pub enum AppError {
    #[error("文件不存在：{0}")]
    NotFound(String),
    #[allow(dead_code)]
    #[error("没有权限：{0}")]
    Denied(String),
    #[error("数据格式不对：{0}")]
    BadData(String),
    #[error("磁盘错误：{0}")]
    Io(#[from] std::io::Error),
    #[error("未知错误：{0}")]
    Other(String),
}

impl Serialize for AppError {
    fn serialize<S: serde::Serializer>(&self, s: S) -> Result<S::Ok, S::Error> {
        use serde::ser::SerializeStruct;
        let code = match self {
            AppError::NotFound(_) => "NOT_FOUND",
            AppError::Denied(_) => "DENIED",
            AppError::BadData(_) => "BAD_DATA",
            AppError::Io(_) => "IO",
            AppError::Other(_) => "OTHER",
        };
        let mut st = s.serialize_struct("AppError", 2)?;
        st.serialize_field("code", code)?;
        st.serialize_field("message", &self.to_string())?;
        st.end()
    }
}

pub type AppResult<T> = Result<T, AppError>;

/// 命令边界兜底：panic 不逃出命令，统一转成 AppError 并记日志
pub fn guard<T, F>(label: &str, f: F) -> AppResult<T>
where
    F: FnOnce() -> AppResult<T>,
{
    match std::panic::catch_unwind(std::panic::AssertUnwindSafe(f)) {
        Ok(v) => v,
        Err(p) => {
            let msg = p
                .downcast_ref::<&str>()
                .map(|s| s.to_string())
                .or_else(|| p.downcast_ref::<String>().cloned())
                .unwrap_or_else(|| "未知 panic".into());
            crate::logging::log_line_global("error", &format!("{label} panic: {msg}"));
            Err(AppError::Other("内部错误，已记录日志".into()))
        }
    }
}
