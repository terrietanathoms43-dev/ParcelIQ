import {createRoot} from "react-dom/client";
import {useEffect,useMemo,useState,type FormEvent} from "react";
import type {Session} from "@supabase/supabase-js";
import {App} from "./App";
import {HttpParcelGateway} from "./api";
import {supabase} from "./auth";
import "./styles.css";

type Mode="signin"|"signup"|"forgot"|"recover";
type Staff={role:"operator"|"staff"|"admin";branch:string|null};
function AuthShell(){
  const [session,setSession]=useState<Session|null>(null);
  const [loading,setLoading]=useState(true);
  const [staff,setStaff]=useState<Staff|null>(null);
  const [accessError,setAccessError]=useState("");
  const [retry,setRetry]=useState(0);
  const [mode,setMode]=useState<Mode>("signin");
  const [email,setEmail]=useState("");
  const [password,setPassword]=useState("");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  useEffect(()=>{
    const client=supabase;
    if(!client){setLoading(false);return;}
    const {data:{subscription}}=client.auth.onAuthStateChange((event,next)=>{
      setSession(next);setLoading(false);
      if(event==="PASSWORD_RECOVERY"){setMode("recover");setStaff(null);}
      if(event==="SIGNED_OUT"){setStaff(null);setMode("signin");}
    });
    return ()=>subscription.unsubscribe();
  },[]);
  useEffect(()=>{
    if(!session?.user.id||mode==="recover"){setStaff(null);return;}
    let active=true;const controller=new AbortController();
    setAccessError("");setStaff(null);
    void (async()=>{
      try{
        const {data}=await supabase!.auth.getSession();
        if(!data.session)throw Error("Sign in again to continue.");
        const response=await fetch("/api/staff/session",{headers:{Authorization:"Bearer "+data.session.access_token},cache:"no-store",signal:controller.signal});
        if(!response.ok)throw Error(response.status===403?"This account is not authorized for staff operations.":response.status===401?"Verify your email and sign in again.":"The parcel service is unavailable. Try again.");
        const body=await response.json();
        if(!["operator","staff","admin"].includes(body.role))throw Error("This account does not have staff access.");
        if(active)setStaff(body);
      }catch(e){if(active)setAccessError(e instanceof Error?e.message:"Unable to verify access.");}
    })();
    return()=>{active=false;controller.abort();};
  },[session?.user.id,mode,retry]);
  const gateway=useMemo(()=>new HttpParcelGateway("/api",async()=>{
    const {data,error}=await supabase!.auth.getSession();
    if(error||!data.session)throw Error("Please sign in to continue.");
    return data.session.access_token;
  }),[session?.user.id]);
  function switchMode(next:Mode){setMode(next);setNotice("");setError("");setPassword("");}
  async function submit(e:FormEvent){
    e.preventDefault();if(!supabase||busy)return;
    setBusy(true);setNotice("");setError("");
    try{
      if(mode==="forgot"){
        const {error}=await supabase.auth.resetPasswordForEmail(email.trim(),{redirectTo:location.origin+"/"});if(error)throw error;
        setNotice("If an account exists, a password reset email has been sent.");
      }else if(mode==="recover"){
        const {error}=await supabase.auth.updateUser({password});if(error)throw error;
        setPassword("");setMode("signin");setNotice("Password updated.");
      }else if(mode==="signup"){
        const {data,error}=await supabase.auth.signUp({email:email.trim(),password,options:{emailRedirectTo:location.origin+"/"}});if(error)throw error;
        setPassword("");if(!data.session){setMode("signin");setNotice("Check your inbox for the verification link, then sign in.");}
      }else{
        const {error}=await supabase.auth.signInWithPassword({email:email.trim(),password});if(error)throw error;setPassword("");
      }
    }catch(e){setError(e instanceof Error?e.message:"Unable to complete this request. Try again.");}
    finally{setBusy(false);}
  }
  async function signOut(){if(!supabase)return;await supabase.auth.signOut({scope:"local"});setSession(null);setStaff(null);switchMode("signin");}
  if(session&&staff&&mode!=="recover")return <App key={session.user.id} gateway={gateway} onSignOut={()=>void signOut()} accountRole={staff.role}/>;
  const title=mode==="signup"?"Create staff account":mode==="forgot"?"Reset password":mode==="recover"?"Choose a new password":"Staff sign in";
  return <div className="auth-page">
    <header className="auth-brand"><span className="brand-mark" aria-hidden="true">P</span><div>ParcelIQ<small>Swiftline Couriers</small></div></header>
    <main className="auth-main">
      <section className="card auth-card" aria-labelledby="auth-heading">
        {loading?<p role="status">Checking your session…</p>:!supabase?<><h1 id="auth-heading">Service unavailable</h1><p>Authentication configuration is missing.</p></>:session&&mode!=="recover"?<>
          <h1 id="auth-heading">Staff access</h1>{accessError?<div role="alert" className="feedback error">{accessError}</div>:<p role="status">Verifying staff access…</p>}
          <button className="primary" type="button" onClick={()=>setRetry(v=>v+1)}>Retry</button><button className="link" type="button" onClick={()=>void signOut()}>Sign out</button>
        </>:<>
          <h1 id="auth-heading">{title}</h1>
          <p>{mode==="forgot"?"Enter your account email to receive a recovery link.":mode==="recover"?"Use a strong new password.":"Access parcel registration, scanning and delivery."}</p>
          {notice&&<div role="status" className="feedback good">{notice}</div>}{error&&<div role="alert" className="feedback error">{error}</div>}
          <form onSubmit={submit} className="form auth-form">
            {mode!=="recover"&&<><label htmlFor="auth-email">Email address</label><input id="auth-email" type="email" autoComplete="email" required value={email} onChange={e=>setEmail(e.target.value)} disabled={busy}/></>}
            {mode!=="forgot"&&<><label htmlFor="auth-password">Password</label><input id="auth-password" type="password" autoComplete={mode==="signin"?"current-password":"new-password"} required minLength={mode==="signin"?undefined:8} value={password} onChange={e=>setPassword(e.target.value)} disabled={busy}/></>}
            <button type="submit" className="primary" disabled={busy}>{busy?"Please wait…":mode==="forgot"?"Send reset link":mode==="recover"?"Update password":mode==="signup"?"Create account":"Sign in"}</button>
          </form>
          {mode==="signin"?<div className="auth-links"><button type="button" className="link" onClick={()=>switchMode("forgot")}>Forgot password?</button><button type="button" className="link" onClick={()=>switchMode("signup")}>Create account</button></div>:mode!=="recover"?<button type="button" className="link" onClick={()=>switchMode("signin")}>Back to sign in</button>:<button className="link" type="button" onClick={()=>void signOut()}>Cancel</button>}
          {(mode==="signin"||mode==="signup")&&<p className="auth-note">Team testing access is open to verified accounts. Use fictional parcel details only.</p>}
        </>}
      </section>
    </main>
  </div>;
}
createRoot(document.getElementById("root")!).render(<AuthShell/>);
